import "server-only";
import { z } from "zod";

/*
  Server configuration, validated once. Secrets live only in environment variables (Vercel project
  settings in production, .env.local in development) and are never sent to the browser or logged.
  See docs/ENVIRONMENT.md for every variable.
*/
const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_URL: z.string().url().default("http://127.0.0.1:3000"),
  DATABASE_URL: z.string().min(1).default("postgres://afterimage:afterimage@127.0.0.1:5432/afterimage"),
  SESSION_SECRET: z.string().optional(),
  TOKEN_ENCRYPTION_KEY: z.string().optional(),
  TOKEN_ENCRYPTION_KEY_PREVIOUS: z.string().optional(),
  SPOTIFY_CLIENT_ID: z.string().optional(),
  SPOTIFY_CLIENT_SECRET: z.string().optional(),
  SPOTIFY_REDIRECT_URI: z.string().url().optional(),
  OWNER_SPOTIFY_USER_IDS: z.string().optional(),
  CRON_SECRET: z.string().optional(),
  PREVIEW_MODE: z.enum(["private", "open"]).optional(),
  AFTERIMAGE_DEMO_MODE: z.enum(["0", "1"]).optional(),
  VERCEL_ENV: z.string().optional(),
  /** Optional: the AI reading of request text (docs/CURATION_ENGINE.md). Unset keeps it off. */
  ANTHROPIC_API_KEY: z.string().optional(),
  /** Optional model override for the AI reading; defaults to src/curation/intent/ai.ts. */
  AFTERIMAGE_AI_MODEL: z.enum(["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"]).optional(),
});

export type Env = z.infer<typeof schema>;

let cached: Env | null = null;

export function env(): Env {
  if (cached) return cached;
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    throw new Error(`Invalid configuration: ${parsed.error.issues.map((i) => i.path.join(".")).join(", ")}`);
  }
  cached = parsed.data;
  return cached;
}

/** Test hook: forget the cached configuration after changing process.env. */
export function resetEnvCache(): void {
  cached = null;
}

export function isProductionDeployment(): boolean {
  const e = env();
  return e.VERCEL_ENV === "production" || (e.NODE_ENV === "production" && appUrlIsPublic());
}

/**
 * Whether X-Real-IP / X-Forwarded-For can be believed. Vercel overwrites them; behind another host
 * they are only trustworthy if its proxy sets them (TRUST_PROXY_HEADERS=1). Locally it doesn't matter.
 */
export function trustProxyHeaders(): boolean {
  return !!process.env.VERCEL || process.env.TRUST_PROXY_HEADERS === "1" || !appUrlIsPublic();
}

function appUrlIsPublic(): boolean {
  const host = new URL(env().APP_URL).hostname;
  return !(host === "127.0.0.1" || host === "localhost" || host === "::1");
}

export function isHttps(): boolean {
  return new URL(env().APP_URL).protocol === "https:";
}

/**
 * Demo mode: the fictional demo catalogue and a simulated music service, with a one-click demo
 * sign-in. Only ever on a loopback APP_URL, never on a deployment, whatever the variable says.
 */
export function isDemoMode(): boolean {
  const e = env();
  if (e.AFTERIMAGE_DEMO_MODE !== "1") return false;
  if (e.VERCEL_ENV || appUrlIsPublic()) return false;
  return true;
}

export function anthropicConfigured(): boolean {
  return !!env().ANTHROPIC_API_KEY;
}

export function spotifyConfigured(): boolean {
  const e = env();
  return !!(e.SPOTIFY_CLIENT_ID && e.SPOTIFY_CLIENT_SECRET);
}

export function spotifyRedirectUri(): string {
  const e = env();
  return e.SPOTIFY_REDIRECT_URI ?? `${e.APP_URL}/api/auth/callback/spotify`;
}

/** Private preview is on unless explicitly opened (public launch needs the owner's approval). */
export function previewIsPrivate(): boolean {
  const mode = env().PREVIEW_MODE;
  if (mode) return mode === "private";
  return isProductionDeployment();
}

export function ownerSpotifyIds(): Set<string> {
  return new Set((env().OWNER_SPOTIFY_USER_IDS ?? "").split(",").map((s) => s.trim()).filter(Boolean));
}

/**
 * The secret for signing cookies. Required on a deployment; development falls back to a fixed
 * value so `pnpm dev` works out of the box (never acceptable in production).
 */
/**
 * Fixed development secrets are only acceptable on a local machine: never on any Vercel
 * deployment (production or preview) and never with a public APP_URL. src/proxy.ts mirrors this.
 */
export function devFallbackAllowed(): boolean {
  return !env().VERCEL_ENV && !appUrlIsPublic();
}

export function sessionSecret(): string {
  const s = env().SESSION_SECRET;
  if (s && s.length >= 32) return s;
  if (!devFallbackAllowed()) throw new Error("SESSION_SECRET (32+ characters) is required on a deployment");
  return "development-only-session-secret-not-for-production-use";
}

/** Missing settings a deployment needs (shown on /api/health as names only, never values). */
export function missingProductionSettings(): string[] {
  const e = env();
  const missing: string[] = [];
  if (!e.SESSION_SECRET || e.SESSION_SECRET.length < 32) missing.push("SESSION_SECRET");
  if (!e.TOKEN_ENCRYPTION_KEY) missing.push("TOKEN_ENCRYPTION_KEY");
  if (!e.SPOTIFY_CLIENT_ID) missing.push("SPOTIFY_CLIENT_ID");
  if (!e.SPOTIFY_CLIENT_SECRET) missing.push("SPOTIFY_CLIENT_SECRET");
  if (!e.CRON_SECRET || e.CRON_SECRET.length < 32) missing.push("CRON_SECRET");
  if (!e.OWNER_SPOTIFY_USER_IDS) missing.push("OWNER_SPOTIFY_USER_IDS");
  return missing;
}
