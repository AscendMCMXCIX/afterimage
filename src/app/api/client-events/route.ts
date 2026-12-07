import { z } from "zod";
import { enforceRateLimit, RateLimitError } from "@/server/rate-limit";
import { clientIpKey } from "@/server/audit";
import { recordOp } from "@/server/metrics";
import { assertSameOrigin } from "@/server/auth/origin";
import { CLIENT_EVENT_CODES, CLIENT_EVENT_KINDS, CLIENT_EVENT_ROUTES } from "@/lib/client-events";

/*
  Anonymous reports from the browser (src/lib/client-events.ts): a fixed kind, a route template
  with ids removed, and a short code. Counted in op_metrics as "client.<kind>:<route>" so the
  owner's Diagnostics page shows where people hit failures. Nothing identifying is accepted or
  stored; anything else in the body is ignored. Only this site's pages may report (same origin),
  only known kinds and codes are accepted, and a route that isn't one of the app's pages is counted
  as "other". Rate-limited per (hashed) address.
*/
const ROUTES = new Set<string>(CLIENT_EVENT_ROUTES);
const body = z.object({
  kind: z.enum(CLIENT_EVENT_KINDS),
  route: z.string().max(200),
  code: z.enum(CLIENT_EVENT_CODES).optional(),
});

export async function POST(request: Request) {
  if (!(await assertSameOrigin(request))) return new Response(null, { status: 403 });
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
  const route = ROUTES.has(parsed.data.route) ? parsed.data.route : "other";
  recordOp(`client.${parsed.data.kind}:${route}`, parsed.data.code ?? "error", 0);
  return new Response(null, { status: 204 });
}
