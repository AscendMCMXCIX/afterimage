#!/usr/bin/env node
/*
  A small secret scanner run before every push (pnpm secrets:scan, and in CI). It reads every file
  git would commit (tracked plus untracked, minus .gitignore) and fails on anything that looks like
  a credential. It prints only the file, line number and rule, never the matched value.
  Allow a deliberate false positive by putting "secret-scan: allow" on the same line.
*/
import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";

const RULES = [
  { id: "private-key", re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/ },
  { id: "aws-access-key", re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { id: "github-token", re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b|\bgithub_pat_[A-Za-z0-9_]{60,}\b/ },
  { id: "slack-token", re: /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/ },
  { id: "stripe-key", re: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/ },
  { id: "jwt", re: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/ },
  { id: "vercel-token", re: /\bvercel_[A-Za-z0-9]{24,}\b/i },
  { id: "supabase-service-key", re: /\bsbp_[a-f0-9]{40}\b/ },
  // A connection string with a password, unless it is the local development database.
  { id: "database-url-password", re: /\bpostgres(?:ql)?:\/\/[^\s:@/]+:(?!afterimage@|uniiverse@|password@|postgres@|\$\{|<)[^\s@/]{6,}@(?!127\.0\.0\.1|localhost)/ },
  // KEY=value assignments of known secret names with a real-looking value.
  { id: "secret-assignment", re: /\b(?:SPOTIFY_CLIENT_SECRET|SESSION_SECRET|TOKEN_ENCRYPTION_KEY(?:_PREVIOUS)?|CRON_SECRET|SUPABASE_SERVICE_ROLE_KEY|STRIPE_SECRET_KEY)\s*[:=]\s*["']?(?![<$]|\.\.\.|your-|changeme|example)[A-Za-z0-9+/=_-]{16,}/ },
];

const SKIP = [/^node_modules\//, /^\.next\//, /^pnpm-lock\.yaml$/, /\.(png|jpe?g|gif|webp|ico|woff2?|ttf|pdf|zip)$/i, /^scripts\/secret-scan\.mjs$/];

const files = execFileSync("git", ["ls-files", "-co", "--exclude-standard"], { encoding: "utf8" })
  .split("\n")
  .filter(Boolean)
  .filter((f) => !SKIP.some((re) => re.test(f)));

let findings = 0;
for (const file of files) {
  let text;
  try {
    if (statSync(file).size > 2_000_000) continue;
    text = readFileSync(file, "utf8");
  } catch {
    continue;
  }
  const lines = text.split("\n");
  lines.forEach((line, i) => {
    if (line.includes("secret-scan: allow")) return;
    for (const rule of RULES) {
      if (rule.re.test(line)) {
        findings++;
        console.error(`${file}:${i + 1}  ${rule.id}`);
      }
    }
  });
  if (/(^|\/)\.env(\.|$)/.test(file) && !file.endsWith(".env.example")) {
    findings++;
    console.error(`${file}  env-file (environment files must not be committed)`);
  }
}

if (findings) {
  console.error(`\nsecret-scan: ${findings} possible secret(s). Remove them, or mark a false positive with "secret-scan: allow".`);
  process.exit(1);
}
console.log(`secret-scan: ${files.length} files checked, nothing found.`);
