/*
  Local / self-hosted worker: runs the scheduler tick in a loop (every 60 s), or once with --once.
  Production uses the /api/cron/tick endpoint instead (docs/DEPLOYMENT.md → Scheduling).
  Run with: pnpm jobs:worker   (needs DATABASE_URL and the same env as the app)
*/
import { register } from "node:module";

async function main() {
  // server-only throws outside Next's bundler; neutralise it for this Node script.
  register("data:text/javascript,export async function resolve(s,c,n){if(s==='server-only')return{url:'data:text/javascript,',shortCircuit:true};return n(s,c)}", import.meta.url);
  const { tick } = await import("../src/server/jobs/tick");
  const once = process.argv.includes("--once");
  do {
    try {
      const r = await tick({ budgetMs: 50_000 });
      console.log(`[worker] scheduled=${r.scheduled} processed=${r.processed} ok=${r.succeeded} retry=${r.retried} failed=${r.failed}`);
    } catch (err) {
      console.error("[worker] tick failed:", err instanceof Error ? err.message : "unknown");
    }
    if (!once) await new Promise((r) => setTimeout(r, 60_000));
  } while (!once);
  process.exit(0);
}

main();
