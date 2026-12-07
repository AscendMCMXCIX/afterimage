import { z } from "zod";
import { searchCatalogAction, searchOpenArtistsAction } from "@/server/actions/create";
import { assertSameOrigin } from "@/server/auth/origin";

/*
  Search as a plain route, so the browser can cancel an outdated query and searches never wait in
  the one-at-a-time queue Next.js keeps for server actions (a search typed while a playlist is
  being made answers at once). Runs exactly the search actions: same caller checks, rate limits
  and results. Read-only; never cached.

  A POST from this site only: what the person typed travels in the body, so it stays out of
  addresses, the hosting provider's request logs and the browser's history, and another site can't
  spend someone's search allowance (or Spotify calls) by linking to it.

    { "q": "night", "types": ["artist", "track"] }   catalogue (Spotify or demo)
    { "q": "night", "source": "open" }               open music data (curation v2)
*/
const input = z.object({
  q: z.string().max(500),
  types: z.array(z.enum(["track", "artist", "album", "playlist"])).max(4).optional(),
  source: z.literal("open").optional(),
});

const headers = { "Cache-Control": "private, no-store" };

export async function POST(request: Request) {
  if (!(await assertSameOrigin(request))) return Response.json({ ok: false, error: "Forbidden", code: "forbidden" }, { status: 403, headers });
  const text = await request.text().catch(() => "");
  let parsed;
  try {
    parsed = text.length <= 2000 ? input.safeParse(JSON.parse(text)) : null;
  } catch {
    parsed = null;
  }
  if (!parsed?.success) return Response.json({ ok: false, error: "Some of the details weren't valid. Please check and try again.", code: "invalid" }, { status: 400, headers });
  const q = parsed.data.q.slice(0, 120);
  const result = parsed.data.source === "open" ? await searchOpenArtistsAction(q) : await searchCatalogAction(q, parsed.data.types ?? ["track", "artist", "album"]);
  return Response.json(result, { headers });
}
