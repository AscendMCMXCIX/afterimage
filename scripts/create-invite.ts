/*
  Creates a private-preview invite from the command line (the owner dashboard can do the same).
  Usage: pnpm preview:invite --label "Sam" [--uses 1] [--days 14]
  The code is printed once and only its hash is stored. Needs DATABASE_URL.
*/
import { register } from "node:module";
import { parseArgs } from "node:util";

async function main() {
  register("data:text/javascript,export async function resolve(s,c,n){if(s==='server-only')return{url:'data:text/javascript,',shortCircuit:true};return n(s,c)}", import.meta.url);
  const { values } = parseArgs({ options: { label: { type: "string" }, uses: { type: "string", default: "1" }, days: { type: "string" } } });
  const label = (values.label ?? "").trim().slice(0, 80);
  const uses = Number(values.uses);
  const days = values.days ? Number(values.days) : null;
  if (!label || !Number.isInteger(uses) || uses < 1 || uses > 100 || (days !== null && (!Number.isInteger(days) || days < 1 || days > 365))) {
    console.error('Usage: pnpm preview:invite --label "Name" [--uses 1-100] [--days 1-365]');
    process.exit(2);
  }
  const { db, schema } = await import("../src/server/db");
  const { sha256Hex } = await import("../src/server/crypto");
  const { normaliseInviteCode } = await import("../src/server/auth/preview");
  const { generateInviteCode } = await import("../src/server/admin/invite-code");
  const code = generateInviteCode();
  await db()
    .insert(schema.previewInvites)
    .values({ codeHash: sha256Hex(normaliseInviteCode(code)), label, maxUses: uses, expiresAt: days ? new Date(Date.now() + days * 86_400_000) : null });
  console.log(`Invite for "${label}" (${uses} use${uses === 1 ? "" : "s"}${days ? `, expires in ${days} days` : ""}):\n\n  ${code}\n\nShown once; only its hash is stored.`);
  process.exit(0);
}

main().catch((err) => {
  console.error("Could not create the invite:", err instanceof Error ? err.message : "unknown error");
  process.exit(1);
});
