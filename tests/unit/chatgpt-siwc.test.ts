import { describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";

vi.mock("server-only", () => ({}));

import { authorizeUrl, chatGptConfig, chatGptStatus, errorFor, grantsPlanUsage, invokeChatGpt, newAuthorization, readResponseStream, refreshIsTerminal, refreshRequest, responsesBody, tokenRequest } from "@/server/creative/chatgpt";
import { PAID_AI_APIS_ALLOWED } from "@/server/ai-policy";

const APPROVED = { CHATGPT_PLAN_USAGE_APPROVED: "1", CHATGPT_OAUTH_CLIENT_ID: "oaiapp_test", CHATGPT_OAUTH_REDIRECT_URI: "https://example.test/api/auth/chatgpt/callback" };

function sse(events: unknown[]): ReadableStream<Uint8Array> {
  const text = events.map((e) => `event: x\ndata: ${JSON.stringify(e)}\n\n`).join("");
  const bytes = new TextEncoder().encode(text);
  return new ReadableStream({
    start(c) {
      // Split mid-event to prove the reader joins chunks.
      c.enqueue(bytes.slice(0, 17));
      c.enqueue(bytes.slice(17));
      c.close();
    },
  });
}

describe("AI policy", () => {
  it("allows no paid AI APIs", () => {
    expect(PAID_AI_APIS_ALLOWED).toBe(false);
  });
});

describe("Sign in with ChatGPT: configuration", () => {
  it("awaits approval unless every value from OpenAI's approval is set", () => {
    expect(chatGptStatus({})).toBe("awaiting_approval");
    expect(chatGptStatus({ ...APPROVED, CHATGPT_PLAN_USAGE_APPROVED: undefined })).toBe("awaiting_approval");
    expect(chatGptStatus({ ...APPROVED, CHATGPT_OAUTH_REDIRECT_URI: "http://insecure.test/cb" })).toBe("awaiting_approval");
    expect(chatGptStatus(APPROVED)).toBe("configured_unverified");
  });

  it("builds the authorization request with PKCE S256, state, nonce and the resource", () => {
    const config = chatGptConfig(APPROVED)!;
    const a = newAuthorization();
    expect(a.challenge).toBe(createHash("sha256").update(a.verifier).digest("base64url"));
    const u = new URL(authorizeUrl(config, a));
    expect(u.origin + u.pathname).toBe("https://auth.openai.com/api/accounts/authorize");
    expect(u.searchParams.get("code_challenge_method")).toBe("S256");
    expect(u.searchParams.get("resource")).toBe("https://api.openai.com/v1");
    expect(u.searchParams.get("scope")).toContain("chatgpt.tokens.use.direct");
    expect(u.searchParams.get("state")).toBe(a.state);
    expect(u.searchParams.get("nonce")).toBe(a.nonce);
  });

  it("sends a public client's id in the body and a confidential client's secret only in the Basic header", () => {
    const pub = tokenRequest(chatGptConfig(APPROVED)!, "code1", "verifier1");
    expect(pub.body.get("client_id")).toBe("oaiapp_test");
    expect(pub.headers.Authorization).toBeUndefined();
    const conf = refreshRequest(chatGptConfig({ ...APPROVED, CHATGPT_OAUTH_CLIENT_SECRET: "s3cret" })!, "rt");
    expect(conf.body.get("client_id")).toBeNull();
    expect(conf.body.toString()).not.toContain("s3cret");
    expect(conf.headers.Authorization).toMatch(/^Basic /);
  });

  it("checks the granted scope and terminal refresh errors", () => {
    expect(grantsPlanUsage("openid offline_access chatgpt.tokens.use.direct")).toBe(true);
    expect(grantsPlanUsage("openid profile")).toBe(false);
    expect(refreshIsTerminal("refresh_token_reused")).toBe(true);
    expect(refreshIsTerminal("temporarily_unavailable")).toBe(false);
  });
});

describe("Sign in with ChatGPT: inference", () => {
  it("builds a Responses body with store false, stream true and nothing the preview rejects", () => {
    const body = responsesBody("model-slug", "Answer in JSON", "hello");
    expect(body).toEqual({ model: "model-slug", instructions: "Answer in JSON", input: [{ role: "user", content: "hello" }], store: false, stream: true });
    for (const k of ["temperature", "top_p", "max_output_tokens", "metadata", "user", "background", "conversation", "previous_response_id", "tools"]) expect(body).not.toHaveProperty(k);
  });

  it("reads the stream to response.completed", async () => {
    await expect(readResponseStream(sse([{ type: "response.output_text.delta", delta: "Hel" }, { type: "response.output_text.delta", delta: "lo" }, { type: "response.completed" }]))).resolves.toBe("Hello");
  });

  it("refuses a stream that ends early or fails", async () => {
    await expect(readResponseStream(sse([{ type: "response.output_text.delta", delta: "Hel" }]))).rejects.toThrow(/ended before/);
    await expect(readResponseStream(sse([{ type: "response.failed", response: { error: { code: "subscription_sharing_usage_limit_exceeded" } } }]))).rejects.toMatchObject({ next: "paused" });
  });

  it("maps the documented errors without any billed fallback", () => {
    expect(errorFor(429, { error: { code: "subscription_sharing_usage_limit_exceeded" } })).toMatchObject({ next: "paused" });
    expect(errorFor(403, { error: { code: "subscription_sharing_user_not_eligible" } })).toMatchObject({ next: "not_eligible" });
    expect(errorFor(401, { error: { code: "subscription_sharing_invalid_user" } })).toMatchObject({ next: "sign_in" });
    expect(errorFor(400, { error: { code: "subscription_sharing_unsupported_capability" } })).toMatchObject({ next: "fix_request" });
    expect(errorFor(503, { detail: "direct routing unavailable" })).toMatchObject({ next: "retry_later" });
  });

  it("refuses to call anything until approved and authorized for plan usage", async () => {
    const fetchImpl = vi.fn();
    await expect(invokeChatGpt({ accessToken: "t", grantedScope: "chatgpt.tokens.use.direct", model: "m", instructions: "i", text: "x" }, { fetchImpl, env: {} })).rejects.toMatchObject({ next: "not_eligible" });
    await expect(invokeChatGpt({ accessToken: "t", grantedScope: "openid", model: "m", instructions: "i", text: "x" }, { fetchImpl, env: APPROVED })).rejects.toMatchObject({ next: "sign_in" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("sends the bearer token only to the Responses endpoint (fake fetch)", async () => {
    const fetchImpl = vi.fn(async () => new Response(sse([{ type: "response.output_text.delta", delta: "ok" }, { type: "response.completed" }]), { status: 200 }));
    await expect(invokeChatGpt({ accessToken: "tok", grantedScope: "chatgpt.tokens.use.direct", model: "m", instructions: "i", text: "x" }, { fetchImpl: fetchImpl as unknown as typeof fetch, env: APPROVED })).resolves.toBe("ok");
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.openai.com/v1/responses");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok");
  });
});
