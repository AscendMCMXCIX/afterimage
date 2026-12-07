import { generateAction } from "@/server/actions/create";
import { assertSameOrigin } from "@/server/auth/origin";
import type { GenerationStage } from "@/lib/generation-stages";

/*
  Playlist generation with live progress. Runs exactly the generate action (same guards, limits
  and allowance: src/server/actions/create.ts) and streams newline-delimited JSON as it goes:

    {"stage":"understand"} … {"stage":"build"} … {"result":{ok,data|error,code}}

  Each stage line is sent when that step really starts on the server. As a route handler it also
  stays out of the browser's one-at-a-time queue for server actions, so searching and other
  requests keep working while a playlist is being made.

  No maxDuration: the route gets the platform's default time limit, as the server action had
  (with Vercel's fluid compute, 300 seconds on Hobby). The browser stops waiting after two minutes
  (src/components/create/create-flow.tsx) and says so; a stream cut short ends in "took too long".
*/

export async function POST(request: Request) {
  if (!(await assertSameOrigin(request))) return Response.json({ ok: false, error: "Forbidden", code: "forbidden" }, { status: 403 });
  let input: unknown;
  try {
    const text = await request.text();
    if (text.length > 100_000) return Response.json({ ok: false, error: "Request too large.", code: "invalid" }, { status: 413 });
    input = JSON.parse(text);
  } catch {
    return Response.json({ ok: false, error: "Some of the details weren't valid. Please check and try again.", code: "invalid" }, { status: 400 });
  }
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (line: unknown) => {
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(line)}\n`));
        } catch {
          // The browser went away; the work finishes and is discarded.
        }
      };
      const result = await generateAction(input, (stage: GenerationStage) => send({ stage }));
      send({ result });
      controller.close();
    },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
}
