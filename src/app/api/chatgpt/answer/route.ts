import { importChatGptAnswerAction } from "@/server/actions/create";
import { assertSameOrigin } from "@/server/auth/origin";

/*
  The manual ChatGPT handoff (docs/CHATGPT.md): the person pastes ChatGPT's answer and this turns it
  into a draft. Runs exactly importChatGptAnswerAction (same guards, limits and allowance). As a
  route handler it stays out of the browser's one-at-a-time queue for server actions, and the
  pasted text travels in the body, never in an address or a request log.
*/

export async function POST(request: Request) {
  if (!(await assertSameOrigin(request))) return Response.json({ ok: false, error: "Forbidden", code: "forbidden" }, { status: 403 });
  let input: unknown;
  try {
    const text = await request.text();
    if (text.length > 120_000) return Response.json({ ok: false, error: "That answer is too long. Ask ChatGPT for fewer tracks.", code: "invalid" }, { status: 413 });
    input = JSON.parse(text);
  } catch {
    return Response.json({ ok: false, error: "Some of the details weren't valid. Please check and try again.", code: "invalid" }, { status: 400 });
  }
  const result = await importChatGptAnswerAction(input);
  return Response.json(result, { headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
}
