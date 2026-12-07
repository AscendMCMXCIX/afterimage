import { z } from "zod";
import { enforceRateLimit, RateLimitError } from "@/server/rate-limit";
import { clientIpKey } from "@/server/audit";
import { recordOp } from "@/server/metrics";

/*
  Anonymous reports from the browser (src/lib/client-events.ts): a fixed kind, a route template
  with ids removed, and a short code. Counted in op_metrics as "client.<kind>:<route>" so the
  owner's Diagnostics page shows where people hit failures. Nothing identifying is accepted or
  stored; anything else in the body is ignored. Rate-limited per (hashed) address.
*/
const body = z.object({
  kind: z.enum(["render_error", "action_timeout", "action_network", "navigation_error"]),
  route: z.string().regex(/^\/[a-z0-9/:_-]{0,79}$/i),
  code: z.string().regex(/^[a-z0-9_]{1,40}$/i).optional(),
});

export async function POST(request: Request) {
  try {
    await enforceRateLimit({ bucket: "client-events", max: 30, windowSeconds: 600 }, await clientIpKey());
  } catch (err) {
    if (err instanceof RateLimitError) return new Response(null, { status: 429 });
    throw err;
  }
  const text = await request.text().catch(() => "");
  if (text.length > 1000) return new Response(null, { status: 413 });
  let parsed;
  try {
    parsed = body.safeParse(JSON.parse(text));
  } catch {
    return new Response(null, { status: 400 });
  }
  if (!parsed.success) return new Response(null, { status: 400 });
  recordOp(`client.${parsed.data.kind}:${parsed.data.route}`, parsed.data.code ?? "error", 0);
  return new Response(null, { status: 204 });
}
