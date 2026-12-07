import "server-only";
import { createHash, randomBytes } from "node:crypto";

/*
  Sign in with ChatGPT, ready for when OpenAI approves AFTERIMAGE (docs/CHATGPT.md).

  STATUS: NOT FUNCTIONAL. No authorized inference request has been made. OpenAI's published
  ChatGPT plan usage covers open-source tools that run on the person's own computer (a loopback
  callback); a remotely hosted website such as AFTERIMAGE needs OpenAI's approval first, through
  its interest form, and an OAuth client that OpenAI enables for the owner's Platform organization.
  Until the owner sets the variables below from that approval, chatGptStatus() reports
  "awaiting_approval", nothing here is called, and the manual handoff is the only ChatGPT path.

  What this module holds, from OpenAI's documentation (developers.openai.com/siwc, read 7 Dec 2026):
  - the authorization request (PKCE S256, state, nonce) and the token and refresh requests;
  - the Responses API request for plan usage: POST /v1/responses with store false and stream true,
    instructions instead of system messages, and none of the parameters the preview rejects;
  - a reader for the event stream that requires response.completed;
  - the documented error codes, each mapped to what the person is told and what happens next
    (never a silent fallback to anything billed).

  Tokens, once there are any, are kept only on the server, encrypted like Spotify's
  (src/server/crypto.ts), never in the browser, logs or addresses. What may go into a request is
  exactly what the manual handoff may copy (src/lib/creative/brief.ts): never Spotify content.
*/

export const OPENAI_ISSUER = "https://auth.openai.com";
export const AUTHORIZE_URL = "https://auth.openai.com/api/accounts/authorize";
export const TOKEN_URL = "https://auth.openai.com/api/accounts/oauth/token";
export const JWKS_URL = "https://auth.openai.com/.well-known/jwks.json";
export const RESPONSES_URL = "https://api.openai.com/v1/responses";
export const MODELS_URL = "https://api.openai.com/v1/models";
export const RESOURCE = "https://api.openai.com/v1";
export const USAGE_URL = "https://chatgpt.com/settings/usage";
/** The scope that must be granted before any inference (documented for plan usage). */
export const DIRECT_SCOPE = "chatgpt.tokens.use.direct";
/** The published plan-usage scopes; an approved partner client uses what OpenAI's approval specifies (CHATGPT_OAUTH_SCOPES). */
export const DEFAULT_SCOPES = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";

export interface ChatGptConfig {
  clientId: string;
  redirectUri: string;
  /** Only for a confidential client (client_secret_basic); set in Vercel, never in the repository. */
  clientSecret: string | null;
  scopes: string;
}

export type ChatGptStatus = "awaiting_approval" | "configured_unverified";

/**
 * Reads the configuration OpenAI's approval provides. All three must be present, and the owner
 * sets CHATGPT_PLAN_USAGE_APPROVED=1 only once OpenAI has confirmed plan usage for this client.
 */
export function chatGptConfig(source: Record<string, string | undefined> = process.env): ChatGptConfig | null {
  const clientId = source.CHATGPT_OAUTH_CLIENT_ID?.trim();
  const redirectUri = source.CHATGPT_OAUTH_REDIRECT_URI?.trim();
  if (source.CHATGPT_PLAN_USAGE_APPROVED !== "1" || !clientId || !redirectUri) return null;
  let url: URL;
  try {
    url = new URL(redirectUri);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  return { clientId, redirectUri, clientSecret: source.CHATGPT_OAUTH_CLIENT_SECRET?.trim() || null, scopes: source.CHATGPT_OAUTH_SCOPES?.trim() || DEFAULT_SCOPES };
}

/** Never "working": that word is earned by an authorized inference request completing, recorded elsewhere. */
export function chatGptStatus(source?: Record<string, string | undefined>): ChatGptStatus {
  return chatGptConfig(source) ? "configured_unverified" : "awaiting_approval";
}

const b64url = (b: Buffer) => b.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** A fresh PKCE verifier and its S256 challenge, plus state and nonce, for one sign-in. */
export function newAuthorization(): { verifier: string; challenge: string; state: string; nonce: string } {
  const verifier = b64url(randomBytes(48));
  return { verifier, challenge: b64url(createHash("sha256").update(verifier).digest()), state: b64url(randomBytes(24)), nonce: b64url(randomBytes(24)) };
}

export function authorizeUrl(config: ChatGptConfig, a: { challenge: string; state: string; nonce: string }): string {
  const u = new URL(AUTHORIZE_URL);
  u.search = new URLSearchParams({
    response_type: "code",
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    scope: config.scopes,
    resource: RESOURCE,
    code_challenge: a.challenge,
    code_challenge_method: "S256",
    state: a.state,
    nonce: a.nonce,
  }).toString();
  return u.toString();
}

/** The token request for an authorization code: body, and the Basic header for a confidential client. */
export function tokenRequest(config: ChatGptConfig, code: string, verifier: string): { body: URLSearchParams; headers: Record<string, string> } {
  const body = new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: config.redirectUri, code_verifier: verifier, resource: RESOURCE });
  return withClient(config, body);
}

export function refreshRequest(config: ChatGptConfig, refreshToken: string): { body: URLSearchParams; headers: Record<string, string> } {
  return withClient(config, new URLSearchParams({ grant_type: "refresh_token", refresh_token: refreshToken, resource: RESOURCE }));
}

function withClient(config: ChatGptConfig, body: URLSearchParams) {
  const headers: Record<string, string> = { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" };
  if (config.clientSecret) headers.Authorization = `Basic ${Buffer.from(`${encodeURIComponent(config.clientId)}:${encodeURIComponent(config.clientSecret)}`).toString("base64")}`;
  else body.set("client_id", config.clientId);
  return { body, headers };
}

/** True only when the granted scope includes plan usage; checked before every inference. */
export function grantsPlanUsage(grantedScope: string | null | undefined): boolean {
  return (grantedScope ?? "").split(/\s+/).includes(DIRECT_SCOPE);
}

/** Refresh errors after which the token set is unusable and the person signs in again. */
const TERMINAL_REFRESH = new Set(["invalid_grant", "invalid_refresh_token", "token_expired", "refresh_token_expired", "refresh_token_invalidated", "refresh_token_reused"]);
export function refreshIsTerminal(code: string | null | undefined): boolean {
  return !!code && TERMINAL_REFRESH.has(code);
}

/**
 * The Responses request body for plan usage. Only the fields the preview accepts: no temperature,
 * top_p, max_output_tokens, metadata, user, background, conversation or previous_response_id, and
 * no hosted tools.
 */
export function responsesBody(model: string, instructions: string, userText: string) {
  return {
    model,
    instructions,
    input: [{ role: "user" as const, content: userText }],
    store: false as const,
    stream: true as const,
  };
}

export class ChatGptError extends Error {
  constructor(
    message: string,
    /** What happens next: ask to sign in again, pause (usage limit), retry later, or fix the request. */
    readonly next: "sign_in" | "paused" | "retry_later" | "fix_request" | "not_eligible",
    readonly code: string | null = null,
  ) {
    super(message);
  }
}

/** Maps a failed response (status and parsed body) to what the person is told. No fallback to anything billed. */
export function errorFor(status: number, body: unknown): ChatGptError {
  const err = body && typeof body === "object" && "error" in body ? (body as { error?: { code?: unknown } }).error : undefined;
  const code = typeof err?.code === "string" ? err.code : null;
  switch (code) {
    case "subscription_sharing_usage_limit_exceeded":
      return new ChatGptError(`You've reached your ChatGPT plan's limit for now. Check ChatGPT settings → Usage (${USAGE_URL}), or use the copy-and-paste handoff meanwhile.`, "paused", code);
    case "subscription_sharing_user_not_eligible":
      return new ChatGptError("ChatGPT plan usage isn't available for this ChatGPT account. The copy-and-paste handoff still works.", "not_eligible", code);
    case "subscription_sharing_usage_unavailable":
    case "subscription_sharing_user_unavailable":
      return new ChatGptError("ChatGPT couldn't confirm your plan just now. Try again in a few minutes.", "retry_later", code);
    case "subscription_sharing_invalid_user":
      return new ChatGptError("ChatGPT didn't accept this sign-in. Sign in with ChatGPT again.", "sign_in", code);
    case "subscription_sharing_unsupported_capability":
    case "subscription_sharing_route_not_supported":
    case "chatpass_v2_scope_not_authorized":
    case "chatpass_v2_invalid_authorization_context":
      return new ChatGptError("ChatGPT refused this kind of request. AFTERIMAGE needs a fix before trying again.", "fix_request", code);
  }
  // Direct admission can answer {"detail": "..."} before a request starts: diagnostic text only.
  if (status === 401) return new ChatGptError("ChatGPT didn't accept this sign-in. Sign in with ChatGPT again.", "sign_in", code);
  if (status === 403) return new ChatGptError("ChatGPT didn't allow this request for your account or region.", "not_eligible", code);
  if (status === 429) return new ChatGptError(`You've reached your ChatGPT plan's limit for now. Check ChatGPT settings → Usage (${USAGE_URL}).`, "paused", code);
  return new ChatGptError("ChatGPT couldn't answer just now. Try again in a few minutes.", "retry_later", code);
}

/**
 * Reads a Responses event stream (server-sent events) to the end: collects the text deltas and
 * requires response.completed; response.failed, response.incomplete or error end it with an error.
 */
export async function readResponseStream(body: ReadableStream<Uint8Array>, opts: { maxChars?: number } = {}): Promise<string> {
  const max = opts.maxChars ?? 80_000;
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let text = "";
  let completed = false;
  const handle = (data: string) => {
    if (!data || data === "[DONE]") return;
    let event: { type?: string; delta?: unknown; response?: { error?: { code?: unknown } } };
    try {
      event = JSON.parse(data);
    } catch {
      return;
    }
    if (event.type === "response.output_text.delta" && typeof event.delta === "string") {
      text += event.delta;
      if (text.length > max) throw new ChatGptError("ChatGPT's answer was too long.", "fix_request");
    } else if (event.type === "response.completed") completed = true;
    else if (event.type === "response.failed" || event.type === "response.incomplete" || event.type === "error") {
      const code = typeof event.response?.error?.code === "string" ? event.response.error.code : null;
      throw code ? errorFor(0, { error: { code } }) : new ChatGptError("ChatGPT stopped before finishing its answer. Try again.", "retry_later", null);
    }
  };
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (value) buffer += decoder.decode(value, { stream: true });
      let cut: number;
      while ((cut = buffer.indexOf("\n\n")) >= 0) {
        const block = buffer.slice(0, cut);
        buffer = buffer.slice(cut + 2);
        handle(
          block
            .split("\n")
            .filter((l) => l.startsWith("data:"))
            .map((l) => l.slice(5).trimStart())
            .join("\n"),
        );
      }
      if (done) break;
    }
  } finally {
    reader.releaseLock();
  }
  if (buffer.trim()) handle(buffer.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trimStart()).join("\n"));
  if (!completed) throw new ChatGptError("ChatGPT's answer ended before it was complete. Try again.", "retry_later");
  return text;
}

/**
 * One plan-usage inference. Refuses to run unless the client is configured from OpenAI's approval
 * and the granted scope includes plan usage. `fetchImpl` is injectable for tests. Not wired to any
 * page or route yet: that waits for the approval and a first verified request.
 */
export async function invokeChatGpt(input: { accessToken: string; grantedScope: string; model: string; instructions: string; text: string }, deps: { fetchImpl?: typeof fetch; env?: Record<string, string | undefined> } = {}): Promise<string> {
  if (!chatGptConfig(deps.env)) throw new ChatGptError("Sign in with ChatGPT isn't set up: it waits for OpenAI's approval. Use the copy-and-paste handoff.", "not_eligible");
  if (!grantsPlanUsage(input.grantedScope)) throw new ChatGptError("This ChatGPT sign-in doesn't include plan usage. Sign in with ChatGPT again.", "sign_in");
  const res = await (deps.fetchImpl ?? fetch)(RESPONSES_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${input.accessToken}`, "Content-Type": "application/json", Accept: "text/event-stream" },
    body: JSON.stringify(responsesBody(input.model, input.instructions, input.text)),
    signal: AbortSignal.timeout(110_000),
  });
  if (!res.ok || !res.body) throw errorFor(res.status, await res.json().catch(() => null));
  return readResponseStream(res.body);
}
