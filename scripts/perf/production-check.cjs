/* eslint-disable @typescript-eslint/no-require-imports -- a plain Node script, run with node, not bundled */
/*
  Signed-out production checks through real browser engines: Chromium at a desktop size and WebKit
  at three iPhone sizes (the Vercel checkpoint refuses plain HTTP clients). Prints no personal data:
  statuses, paths, header names, sizes and counts only. Needs no sign-in or secret.

  Usage: node scripts/perf/production-check.cjs <expected 7-character commit>
  BASE overrides the address. Through a proxy, set HTTPS_PROXY (user and password are read from it).
*/
const { chromium, webkit, devices } = require('playwright');
const crypto = require('crypto');
const BASE = process.env.BASE || 'https://afterimage-playlists.vercel.app';
const OLD = 'https://afterimage-phi.vercel.app';
const PX = process.env.HTTPS_PROXY ? (() => { const u = new URL(process.env.HTTPS_PROXY); return { server: `${u.protocol}//${u.host}`, username: decodeURIComponent(u.username) || undefined, password: decodeURIComponent(u.password) || undefined }; })() : undefined;
const EXPECT = process.argv[2] || '';
const HDRS = ['strict-transport-security', 'content-security-policy', 'x-frame-options', 'x-content-type-options', 'referrer-policy', 'permissions-policy'];
const PAGES = ['/', '/signin', '/create', '/import', '/playlists', '/settings', '/admin', '/legal', '/legal/terms', '/legal/privacy', '/legal/cookies', '/legal/data', '/legal/attribution', '/legal/acceptable-use', '/no-such-page'];
const PROFILES = [
  ['chromium-desktop', chromium, { viewport: { width: 1440, height: 900 } }],
  ['webkit-iphone-13', webkit, devices['iPhone 13']],
  ['webkit-iphone-se', webkit, devices['iPhone SE']],
  ['webkit-iphone-15-pro-max', webkit, devices['iPhone 15 Pro Max']],
];
const results = { fail: [], pass: 0 };
function check(name, ok, detail) { if (ok) results.pass++; else results.fail.push(`${name}: ${detail}`); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`); }
const region = (h) => { const parts = (h['x-vercel-id'] || '').split('::'); return parts.length >= 3 ? parts[parts.length - 2] : '(none)'; };

async function passCheckpoint(p) {
  await p.goto(BASE + '/api/health', { waitUntil: 'networkidle', timeout: 60000 });
  for (let i = 0; i < 30; i++) { const t = await p.textContent('body').catch(() => ''); if (t && t.trim().startsWith('{')) break; await p.waitForTimeout(1000); }
  return (await p.textContent('body')).trim();
}

(async () => {
  for (const [profileName, bt, dev] of PROFILES) {
    let name = profileName;
    const b = await bt.launch({ proxy: PX });
    const ctx = await b.newContext({ ...dev, proxy: PX });
    const p = await ctx.newPage();
    const errors = [];
    p.on('pageerror', (e) => errors.push('pageerror: ' + e.message.slice(0, 120)));
    p.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 120)); });
    try {
      const healthText = await passCheckpoint(p);
      let health = {};
      try { health = JSON.parse(healthText); } catch { check(`[${name}] health is JSON`, false, healthText.slice(0, 80)); }
      check(`[${name}] health ok`, health.ok === true && health.database === 'ok', `ok=${health.ok} database=${health.database} missing=${JSON.stringify(health.missingSettings)}`);
      check(`[${name}] health version`, !EXPECT || health.version === EXPECT, `version=${health.version} expected=${EXPECT}`);
      check(`[${name}] statement timeout in force`, health.statementTimeout === '20s', `statementTimeout=${health.statementTimeout}`);
      check(`[${name}] spotify configured, not demo`, health.spotify === 'configured' && health.demoMode === false, `spotify=${health.spotify} demoMode=${health.demoMode}`);
      const hr = await ctx.request.get(BASE + '/api/health');
      check(`[${name}] function region syd1`, region(hr.headers()) === 'syd1', `x-vercel-id function region=${region(hr.headers())}`);

      for (const path of PAGES) {
        const t0 = Date.now();
        const r = await p.goto(BASE + path, { waitUntil: 'networkidle', timeout: 60000 });
        await p.waitForTimeout(800);
        const ms = Date.now() - t0;
        const finalPath = new URL(p.url()).pathname;
        const overflow = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        const text = (await p.textContent('body').catch(() => '')) || '';
        const crashed = /something went wrong|application error/i.test(text);
        const expected404 = path === '/no-such-page';
        // While the private preview is on, an unknown page goes to the preview gate like every members page.
        const okStatus = expected404 ? (r.status() === 404 || finalPath === '/preview') : r.status() < 400;
        check(`[${name}] ${path}`, okStatus && overflow <= 0 && !crashed, `${r.status()} -> ${finalPath} ${ms}ms overflow=${overflow}px${crashed ? ' CRASH TEXT' : ''}`);
        if (path === '/') {
          const h = r.headers();
          const missing = HDRS.filter((k) => !h[k]);
          check(`[${name}] security headers`, missing.length === 0, missing.length ? 'missing ' + missing.join(',') : HDRS.length + ' present');
          const meta = await p.evaluate(() => ({
            manifest: !!document.querySelector('link[rel="manifest"]'),
            appleIcon: !!document.querySelector('link[rel="apple-touch-icon"]'),
            capable: !!document.querySelector('meta[name="apple-mobile-web-app-capable"], meta[name="mobile-web-app-capable"]'),
            viewport: document.querySelector('meta[name="viewport"]')?.getAttribute('content') || '',
          }));
          check(`[${name}] Home Screen meta`, meta.manifest && meta.appleIcon && meta.capable && /width=device-width/.test(meta.viewport), JSON.stringify(meta));
        }
      }

      // Members-only pages must not render for a forged session cookie. Without a valid preview pass
      // this reaches only the private-preview gate (src/proxy.ts), which runs before any session check.
      await ctx.addCookies([{ name: '__Host-ai_session', value: 'forged.' + 'a'.repeat(40), url: BASE + '/', secure: true, sameSite: 'Lax' }]);
      for (const path of ['/playlists', '/admin', '/settings']) {
        const r = await p.goto(BASE + path, { waitUntil: 'networkidle', timeout: 60000 });
        await p.waitForTimeout(800);
        const finalPath = new URL(p.url()).pathname;
        const text = (await p.textContent('body').catch(() => '')) || '';
        const signedInUi = /sign out|admin → errors|jobs/i.test(text) && !/sign in/i.test(text);
        check(`[${name}] forged session, no preview pass, on ${path}`, (finalPath !== path || r.status() >= 400) && !signedInUi, `${r.status()} -> ${finalPath}`);
      }
      await ctx.clearCookies({ name: '__Host-ai_session' });

      if (name === 'chromium-desktop' || name === 'webkit-iphone-13') {
        // HTTP checks: Playwright's request client, not the page's engine, so the WebKit run adds no
        // Safari coverage to them. Labelled "http".
        name = `http, ${name}`;
        // Members' API routes and pages refuse no preview pass, a forged one and an expired one.
        const b64u = (v) => Buffer.from(v).toString('base64url');
        const passes = [['no pass', null], ['forged pass', b64u(JSON.stringify({ exp: Date.now() + 86400000, src: 'forged' })) + '.' + b64u(crypto.randomBytes(32))], ['expired pass with a bad signature', b64u(JSON.stringify({ exp: 1, src: 'x' })) + '.' + b64u(crypto.randomBytes(32))]];
        for (const [label, value] of passes) {
          await ctx.clearCookies({ name: '__Host-ai_preview' });
          if (value) await ctx.addCookies([{ name: '__Host-ai_preview', value, url: BASE + '/', secure: true, sameSite: 'Lax' }]);
          for (const [method, path] of [['GET', '/api/search?q=test'], ['POST', '/api/generate'], ['POST', '/api/chatgpt/answer'], ['GET', '/api/account/export'], ['GET', '/api/ping']]) {
            const r = await ctx.request.fetch(BASE + path, { method, maxRedirects: 0, headers: { 'content-type': 'application/json', origin: BASE }, data: method === 'POST' ? '{}' : undefined });
            check(`[${name}] ${label}: ${method} ${path.replace(/\?.*/, '')} refused`, r.status() === 401, `status=${r.status()}`);
          }
          const pg = await ctx.request.get(BASE + '/playlists', { maxRedirects: 0 });
          const pgLoc = (pg.headers()['location'] || '').replace(/\?.*/, '');
          check(`[${name}] ${label}: /playlists goes to the gate`, pg.status() >= 300 && pg.status() < 400 && /\/preview$/.test(pgLoc), `status=${pg.status()} -> ${pgLoc}`);
        }
        await ctx.clearCookies({ name: '__Host-ai_preview' });
        const t1 = await ctx.request.get(BASE + '/api/cron/tick', { maxRedirects: 0 });
        check(`[${name}] cron tick without auth`, t1.status() === 401, `status=${t1.status()}`);
        const t2 = await ctx.request.get(BASE + '/api/cron/tick', { headers: { authorization: 'Bearer wrong-secret' }, maxRedirects: 0 });
        check(`[${name}] cron tick with a wrong secret`, t2.status() === 401, `status=${t2.status()}`);
        const d = await ctx.request.post(BASE + '/api/auth/demo', { maxRedirects: 0 });
        check(`[${name}] demo sign-in closed in production`, d.status() === 404, `status=${d.status()}`);
        const m = await ctx.request.get(BASE + '/manifest.webmanifest');
        let man = {}; try { man = await m.json(); } catch {}
        check(`[${name}] manifest`, m.status() === 200 && man.display === 'standalone' && Array.isArray(man.icons) && man.icons.length > 0, `status=${m.status()} display=${man.display} icons=${(man.icons || []).length}`);
        const s = await ctx.request.get(BASE + '/api/auth/spotify?age=confirmed&next=%2Fcreate', { maxRedirects: 0 });
        const loc = s.headers()['location'] || '';
        let q = new URLSearchParams();
        try { q = new URL(loc).searchParams; } catch {}
        const okAuth = loc.startsWith('https://accounts.spotify.com/authorize') && /^https:\/\/afterimage-(phi|playlists)\.vercel\.app\/api\/auth\/callback\/spotify$/.test(q.get('redirect_uri') || '') && q.get('code_challenge_method') === 'S256' && (q.get('state') || '').length >= 16;
        check(`[${name}] Spotify sign-in redirect`, okAuth, `status=${s.status()} host=${loc ? new URL(loc).host : '(none)'} redirect_uri=${q.get('redirect_uri')} pkce=${q.get('code_challenge_method')} state_len=${(q.get('state') || '').length} scope="${q.get('scope')}"`);
        const cookieAttrs = s.headersArray().filter((h) => h.name.toLowerCase() === 'set-cookie').map((h) => h.value.split(';').map((x) => x.trim()).map((x, i) => (i === 0 ? x.split('=')[0] : x.split('=')[0])).join(';'));
        check(`[${name}] oauth cookie attributes`, cookieAttrs.some((c) => /^__Host-ai_oauth;/.test(c) && /Secure/i.test(c) && /HttpOnly/i.test(c)), cookieAttrs.join(' | '));
        const old = await ctx.request.get(OLD + '/api/auth/callback/spotify?code=x&state=y', { maxRedirects: 0 });
        check(`[${name}] old domain forwards the Spotify callback with its query`, old.status() >= 300 && old.status() < 400 && (old.headers()['location'] || '') === BASE + '/api/auth/callback/spotify?code=x&state=y', `status=${old.status()} location=${(old.headers()['location'] || '').replace(/\?.*/, '?…')}`);
        const cb = await ctx.request.get(BASE + '/api/auth/callback/spotify?code=x&state=forged', { maxRedirects: 0 });
        const cbLoc = (cb.headers()['location'] || '').replace(/\?.*/, '');
        check(`[${name}] callback with a forged state is refused`, cb.status() >= 300 && cb.status() < 500 && !/\/(playlists|create)$/.test(cbLoc) && !(cb.headersArray().some((h) => h.name.toLowerCase() === 'set-cookie' && /__Host-ai_session=[^;]{10,}/.test(h.value))), `status=${cb.status()} location=${cbLoc}`);
      }
    } catch (e) { check(`[${name}] run`, false, e.message.slice(0, 200)); }
    name = profileName;
    // Third-party hosts only: an AFTERIMAGE error that mentions Spotify still counts.
    const ours = errors.filter((e) => !/scdn\.co|recaptcha|google|vercel\.live|_vercel/i.test(e));
    check(`[${name}] no page errors on AFTERIMAGE pages`, ours.length === 0, `${ours.length} errors${ours.length ? ': ' + ours.slice(0, 3).join(' ; ') : ''}`);
    await b.close();
  }
  console.log(`\nSUMMARY: ${results.pass} passed, ${results.fail.length} failed`);
  results.fail.forEach((f) => console.log('  - ' + f));
})();
