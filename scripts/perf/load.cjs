/* eslint-disable @typescript-eslint/no-require-imports -- a plain Node script, run with node, not bundled */
/*
  Simultaneous operations against a local demo server: several signed-in demo listeners at once,
  each generating a playlist while also searching, loading pages and checking health, the way a
  person tapping around during a generation does. Not part of the test suite; run on purpose:

    node scripts/perf/load.cjs --base http://127.0.0.1:3000 --users 8 --label after

  Reports, per kind of request: count, status codes, p50/p95/max latency, and any request that
  failed or answered 5xx. Uses the demo sign-in, so it can't run against production. Nothing
  about any account is written to the results.
*/
const { mkdirSync, writeFileSync } = require("node:fs");

const args = process.argv.slice(2);
const arg = (n, d) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d);
const BASE = arg("base", "http://127.0.0.1:3000");
const USERS = Number(arg("users", "8"));
const ROUNDS = Number(arg("rounds", "3"));
const LABEL = arg("label", "run");
if (!/^http:\/\/(127\.0\.0\.1|localhost)/.test(BASE)) throw new Error("load.cjs runs only against a local demo server");

const samples = {};
function note(kind, ms, status, ok) {
  (samples[kind] ??= []).push({ ms, status, ok });
}
async function timed(kind, fn) {
  const t0 = performance.now();
  try {
    const res = await fn();
    note(kind, performance.now() - t0, res.status, res.ok || (res.status >= 300 && res.status < 400));
    return res;
  } catch {
    note(kind, performance.now() - t0, "error", false);
    return null;
  }
}

async function signIn(i) {
  const res = await fetch(`${BASE}/api/auth/demo`, { method: "POST", redirect: "manual", headers: { Origin: BASE, "content-type": "application/x-www-form-urlencoded", "x-forwarded-for": `198.18.1.${i + 1}` }, body: new URLSearchParams({ role: "listener", who: `load-${Date.now().toString(36)}-${i}`, next: "/", age: "confirmed" }) });
  const cookie = (res.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
  if (!cookie) throw new Error(`sign-in ${i} answered ${res.status} without a cookie`);
  return cookie;
}

async function user(i) {
  const cookie = await signIn(i);
  const h = { cookie, Origin: BASE, "x-forwarded-for": `198.18.1.${i + 1}` };
  for (let r = 0; r < ROUNDS; r++) {
    const generate = timed("generate", async () => {
      const res = await fetch(`${BASE}/api/generate`, { method: "POST", headers: { ...h, "content-type": "application/json" }, body: JSON.stringify({ name: `Load ${i}.${r}`, targetDurationMs: 30 * 60_000, references: [{ kind: "genre", label: ["melodic bass", "lo-fi", "dubstep", "k-pop"][(i + r) % 4] }], advanced: { maxPerArtist: 3 }, idempotencyKey: `load-${i}-${r}-${Date.now().toString(36)}` }) });
      const text = await res.text();
      const last = text.trim().split("\n").pop() ?? "";
      const ok = res.ok && /"result":\{"ok":true/.test(last);
      return { status: res.status, ok };
    });
    const others = Promise.all([
      timed("search", () => fetch(`${BASE}/api/search`, { method: "POST", headers: { ...h, "content-type": "application/json" }, body: JSON.stringify({ q: ["night", "bass", "sun", "rain"][r % 4], types: ["artist", "track"] }) })),
      timed("page:/playlists", () => fetch(`${BASE}/playlists`, { headers: h })),
      timed("page:/create", () => fetch(`${BASE}/create`, { headers: h })),
      timed("page:/import", () => fetch(`${BASE}/import`, { headers: h })),
      timed("ping", () => fetch(`${BASE}/api/ping`)),
    ]);
    await Promise.all([generate, others]);
  }
}

const pct = (xs, p) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? Math.round(s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]) : null;
};

(async () => {
  const t0 = Date.now();
  await Promise.all(Array.from({ length: USERS }, (_, i) => user(i)));
  const summary = {};
  for (const [kind, xs] of Object.entries(samples)) {
    const statuses = {};
    for (const x of xs) statuses[x.status] = (statuses[x.status] ?? 0) + 1;
    summary[kind] = { n: xs.length, failed: xs.filter((x) => !x.ok).length, statuses, p50: pct(xs.map((x) => x.ms), 50), p95: pct(xs.map((x) => x.ms), 95), max: Math.round(Math.max(...xs.map((x) => x.ms))) };
    console.log(kind.padEnd(18), JSON.stringify(summary[kind]));
  }
  const out = `test-results/perf/load-${LABEL}.json`;
  mkdirSync("test-results/perf", { recursive: true });
  writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), label: LABEL, users: USERS, rounds: ROUNDS, wallMs: Date.now() - t0, summary }, null, 2));
  console.log(`wall ${Date.now() - t0} ms; written ${out}`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
