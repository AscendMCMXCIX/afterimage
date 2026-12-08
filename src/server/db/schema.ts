import { sql } from "drizzle-orm";
import { bigint, boolean, date, index, integer, jsonb, pgTable, primaryKey, smallint, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import type { PlaylistItem, GenerationRequest, IdentityProfile } from "@/lib/playlist-types";

/*
  AFTERIMAGE schema (docs/ARCHITECTURE.md → Data model).
  - Every user-owned row carries user_id and every query filters by it (user data isolation).
  - Provider tokens are stored encrypted (AES-256-GCM, src/server/crypto.ts), never in plain text.
  - Session tokens and invite codes are stored only as SHA-256 hashes.
  - Guest activity is not stored, apart from anonymous usage counters keyed by a hashed guest id.
*/

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const createdAt = () => ts("created_at").notNull().defaultNow();

export const users = pgTable(
  "users",
  {
  id: uuid("id").primaryKey().defaultRandom(),
  displayName: text("display_name").notNull(),
  avatarUrl: text("avatar_url"),
  role: text("role", { enum: ["user", "owner"] }).notNull().default("user"),
  previewAccess: boolean("preview_access").notNull().default(false),
  timezone: text("timezone").notNull().default("UTC"),
  preferences: jsonb("preferences").$type<UserPreferences>().notNull().default(sql`'{}'::jsonb`),
  /** Set by the demo provider's sign-in only (never in production). */
  isDemo: boolean("is_demo").notNull().default(false),
  createdAt: createdAt(),
  lastActiveAt: ts("last_active_at").notNull().defaultNow(),
  /** When the person confirmed they are 16 or older (Terms §2). No date of birth is stored. */
  ageConfirmedAt: ts("age_confirmed_at"),
  /** Set when the account reaches the inactivity limit; it is deleted after the notice period unless used again. */
  deletionScheduledAt: ts("deletion_scheduled_at"),
}, (t) => [index("users_last_active").on(t.lastActiveAt)]);

export interface UserPreferences {
  explicit?: "allow" | "avoid";
  discovery?: number; // 0..100
  defaultDurationMin?: number;
  defaultRotationPercent?: number;
  excludedArtists?: { id: string; name: string }[];
}

export const identities = pgTable(
  "identities",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    provider: text("provider", { enum: ["spotify", "demo"] }).notNull(),
    providerUserId: text("provider_user_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("identities_provider_uid").on(t.provider, t.providerUserId), index("identities_user").on(t.userId)],
);

export const providerConnections = pgTable(
  "provider_connections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    provider: text("provider", { enum: ["spotify", "demo"] }).notNull(),
    providerUserId: text("provider_user_id").notNull(),
    accessTokenEnc: text("access_token_enc"),
    refreshTokenEnc: text("refresh_token_enc"),
    expiresAt: ts("expires_at"),
    scopes: text("scopes").notNull().default(""),
    status: text("status", { enum: ["active", "revoked", "error"] }).notNull().default("active"),
    lastError: text("last_error"),
    /** When the person last authorised the app (Spotify refresh tokens expire six months later). */
    authorizedAt: ts("authorized_at").notNull().defaultNow(),
    createdAt: createdAt(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("provider_connections_user_provider").on(t.userId, t.provider)],
);

export const sessions = pgTable(
  "sessions",
  {
    /** SHA-256 (hex) of the session token; the token itself is only ever in the cookie. */
    id: text("id").primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
    expiresAt: ts("expires_at").notNull(),
    idleExpiresAt: ts("idle_expires_at").notNull(),
    lastSeenAt: ts("last_seen_at").notNull().defaultNow(),
    userAgent: text("user_agent"),
  },
  (t) => [index("sessions_user").on(t.userId), index("sessions_expires").on(t.expiresAt)],
);

export const previewInvites = pgTable("preview_invites", {
  id: uuid("id").primaryKey().defaultRandom(),
  codeHash: text("code_hash").notNull().unique(),
  label: text("label").notNull(),
  maxUses: integer("max_uses").notNull().default(1),
  uses: integer("uses").notNull().default(0),
  expiresAt: ts("expires_at"),
  revokedAt: ts("revoked_at"),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
});

export const playlists = pgTable(
  "playlists",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    origin: text("origin", { enum: ["generated", "imported"] }).notNull(),
    provider: text("provider", { enum: ["spotify", "demo"] }),
    providerPlaylistId: text("provider_playlist_id"),
    /** The provider's snapshot as of our last read or write; a different one means it changed elsewhere. */
    providerSnapshotId: text("provider_snapshot_id"),
    lastSyncedAt: ts("last_synced_at"),
    targetDurationMs: integer("target_duration_ms").notNull(),
    request: jsonb("request").$type<GenerationRequest>(),
    identity: jsonb("identity").$type<IdentityProfile>(),
    currentVersion: integer("current_version").notNull().default(0),
    /**
     * The version being written to the music service, until the write is confirmed (markSynced).
     * A write cut off partway (a rate limit after the first 100 tracks) leaves the Spotify playlist
     * holding the start of this version under a new snapshot; readRemote then knows it as our own
     * unfinished write, not edits made elsewhere.
     */
    pendingPushVersion: integer("pending_push_version"),
    createdAt: createdAt(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("playlists_user").on(t.userId, t.updatedAt), uniqueIndex("playlists_provider_link").on(t.userId, t.provider, t.providerPlaylistId)],
);

export const playlistVersions = pgTable(
  "playlist_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    playlistId: uuid("playlist_id").notNull().references(() => playlists.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    items: jsonb("items").$type<PlaylistItem[]>().notNull(),
    reason: text("reason", { enum: ["generated", "edited", "imported", "refreshed", "restored", "external", "optimised", "rebuilt"] }).notNull(),
    author: text("author", { enum: ["user", "automation"] }).notNull().default("user"),
    note: text("note"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("playlist_versions_unique").on(t.playlistId, t.version)],
);

export const automations = pgTable(
  "automations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    playlistId: uuid("playlist_id").notNull().unique().references(() => playlists.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    enabled: boolean("enabled").notNull().default(true),
    paused: boolean("paused").notNull().default(false),
    frequency: text("frequency", { enum: ["daily", "weekly"] }).notNull().default("weekly"),
    /** 0 = Sunday … 6 = Saturday; used when weekly. */
    daysOfWeek: smallint("days_of_week").array().notNull().default(sql`'{1}'::smallint[]`),
    timeOfDay: text("time_of_day").notNull().default("07:00"),
    timezone: text("timezone").notNull().default("UTC"),
    rotationPercent: smallint("rotation_percent").notNull().default(15),
    /** When an external edit is detected: adopt it as the new baseline, or skip the run. */
    onExternalChange: text("on_external_change", { enum: ["adopt", "skip"] }).notNull().default("adopt"),
    nextRunAt: ts("next_run_at"),
    lastRunAt: ts("last_run_at"),
    lastStatus: text("last_status"),
    consecutiveFailures: integer("consecutive_failures").notNull().default(0),
    /** When the automation was last turned on or resumed; orders automations when the usage limit drops. */
    enabledAt: ts("enabled_at").notNull().defaultNow(),
    createdAt: createdAt(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("automations_due").on(t.nextRunAt).where(sql`${t.enabled} and not ${t.paused}`), index("automations_user").on(t.userId)],
);

export const refreshRuns = pgTable(
  "refresh_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    playlistId: uuid("playlist_id").notNull().references(() => playlists.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    trigger: text("trigger", { enum: ["schedule", "manual"] }).notNull(),
    status: text("status", { enum: ["running", "succeeded", "failed", "skipped"] }).notNull().default("running"),
    scheduledFor: ts("scheduled_for"),
    startedAt: ts("started_at").notNull().defaultNow(),
    finishedAt: ts("finished_at"),
    fromVersion: integer("from_version"),
    toVersion: integer("to_version"),
    added: integer("added").notNull().default(0),
    removed: integer("removed").notNull().default(0),
    message: text("message"),
    externalChangeDetected: boolean("external_change_detected").notNull().default(false),
    seenAt: ts("seen_at"),
  },
  (t) => [
    index("refresh_runs_playlist").on(t.playlistId, t.startedAt),
    index("refresh_runs_user_unseen").on(t.userId, t.seenAt),
    // Concurrency guard: at most one refresh in progress per playlist.
    uniqueIndex("refresh_runs_one_running").on(t.playlistId).where(sql`status = 'running'`),
  ],
);

/** Rotation memory: which tracks a managed playlist has added and removed, so refreshes don't cycle the same songs. */
export const trackHistory = pgTable(
  "track_history",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    playlistId: uuid("playlist_id").notNull().references(() => playlists.id, { onDelete: "cascade" }),
    trackKey: text("track_key").notNull(),
    event: text("event", { enum: ["added", "removed"] }).notNull(),
    at: ts("at").notNull().defaultNow(),
  },
  (t) => [index("track_history_playlist").on(t.playlistId, t.at)],
);

export const feedback = pgTable(
  "feedback",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["dislike_track", "dislike_artist", "like_track"] }).notNull(),
    /** Normalised track key (src/lib/track-key.ts) or provider artist id. */
    subjectKey: text("subject_key").notNull(),
    label: text("label").notNull(),
    playlistId: uuid("playlist_id").references(() => playlists.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("feedback_unique").on(t.userId, t.kind, t.subjectKey)],
);

export const jobs = pgTable(
  "jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    type: text("type").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    status: text("status", { enum: ["queued", "running", "succeeded", "failed", "dead"] }).notNull().default("queued"),
    idempotencyKey: text("idempotency_key").unique(),
    runAt: ts("run_at").notNull().defaultNow(),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(5),
    lockedBy: text("locked_by"),
    lockedUntil: ts("locked_until"),
    lastError: text("last_error"),
    createdAt: createdAt(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
    finishedAt: ts("finished_at"),
  },
  (t) => [index("jobs_ready").on(t.status, t.runAt), index("jobs_created").on(t.createdAt)],
);

export const usageEvents = pgTable(
  "usage_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    /** Hashed guest id (no personal data) for guest allowances. */
    guestKey: text("guest_key"),
    kind: text("kind", { enum: ["generate", "replace", "refresh", "import", "export"] }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("usage_events_user").on(t.userId, t.kind, t.createdAt), index("usage_events_guest").on(t.guestKey, t.kind, t.createdAt), index("usage_events_created").on(t.createdAt)],
);

export const apiUsage = pgTable(
  "api_usage",
  {
    provider: text("provider").notNull(),
    operation: text("operation").notNull(),
    day: date("day", { mode: "string" }).notNull(),
    calls: integer("calls").notNull().default(0),
    errors: integer("errors").notNull().default(0),
    rateLimited: integer("rate_limited").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.provider, t.operation, t.day] })],
);

export const auditLog = pgTable(
  "audit_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    actorUserId: uuid("actor_user_id").references(() => users.id, { onDelete: "set null" }),
    action: text("action").notNull(),
    targetType: text("target_type"),
    targetId: text("target_id"),
    details: jsonb("details").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    createdAt: createdAt(),
  },
  (t) => [index("audit_log_created").on(t.createdAt)],
);

export const securityEvents = pgTable(
  "security_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: text("kind").notNull(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    ipHash: text("ip_hash"),
    details: jsonb("details").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    createdAt: createdAt(),
  },
  (t) => [index("security_events_created").on(t.createdAt)],
);

export const appErrors = pgTable(
  "app_errors",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    source: text("source").notNull(),
    message: text("message").notNull(),
    context: jsonb("context").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    createdAt: createdAt(),
  },
  (t) => [index("app_errors_created").on(t.createdAt)],
);

export const rateLimits = pgTable("rate_limits", {
  key: text("key").primaryKey(),
  windowStart: ts("window_start").notNull(),
  count: integer("count").notNull().default(0),
});

export const appSettings = pgTable("app_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").$type<unknown>().notNull(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
});

/** The demo provider's simulated remote playlists (demo mode only; never used with Spotify). */
export const demoRemotePlaylists = pgTable("demo_remote_playlists", {
  id: text("id").primaryKey(),
  ownerProviderUserId: text("owner_provider_user_id").notNull(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  snapshot: integer("snapshot").notNull().default(1),
  trackIds: jsonb("track_ids").$type<string[]>().notNull(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

/**
 * Notices for the owner (dead jobs, error spikes, failing automations, inactive-account deletions).
 * One row per open problem (dedupe_key); repeats raise the count instead of adding rows. Holds counts
 * and anonymous ids only, never a listener's name or music data.
 */
export const ownerNotifications = pgTable(
  "owner_notifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: text("kind", { enum: ["dead_job", "error_spike", "automation_failing", "accounts_deleted"] }).notNull(),
    severity: text("severity", { enum: ["info", "warning", "critical"] }).notNull().default("warning"),
    title: text("title").notNull(),
    body: text("body").notNull().default(""),
    href: text("href"),
    /** Open notices are unique per key; once read, the next occurrence opens a new one. */
    dedupeKey: text("dedupe_key").notNull(),
    occurrences: integer("occurrences").notNull().default(1),
    firstAt: ts("first_at").notNull().defaultNow(),
    lastAt: ts("last_at").notNull().defaultNow(),
    readAt: ts("read_at"),
  },
  (t) => [uniqueIndex("owner_notifications_open").on(t.dedupeKey).where(sql`${t.readAt} is null`), index("owner_notifications_last").on(t.lastAt)],
);

/**
 * Curation v2: cached metadata from open music databases (MusicBrainz, ListenBrainz). Independent
 * data only, with its source and licence; never Spotify data. Expired rows are purged by the tick.
 */
export const metadataCache = pgTable(
  "metadata_cache",
  {
    key: text("key").primaryKey(),
    value: jsonb("value").notNull(),
    source: text("source").notNull(),
    licence: text("licence").notNull(),
    fetchedAt: ts("fetched_at").notNull().defaultNow(),
    expiresAt: ts("expires_at").notNull(),
  },
  (t) => [index("metadata_cache_expires").on(t.expiresAt)],
);

/** Curation v2: AI request-reading spend per UTC day, in millionths of a US dollar. Counts only. */
export const aiUsageDaily = pgTable("ai_usage_daily", {
  day: date("day").primaryKey(),
  usdMicros: integer("usd_micros").notNull().default(0),
  calls: integer("calls").notNull().default(0),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

/**
 * Curation v2: a member's optional preferences (src/curation/preferences/profile.ts), from what
 * they set and the feedback they give in AFTERIMAGE. Never from Spotify listening activity.
 */
export const userPreferences = pgTable("user_preferences", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  profile: jsonb("profile").notNull(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

/**
 * Operational metrics: per UTC day, operation and outcome, how many there were and how long they
 * took. Anonymous counts only (no user, no input, no provider data). Operations are fixed names
 * ("action.generate", "page", "client.render_error:/playlists/:id"); outcomes are result codes.
 */
export const opMetrics = pgTable(
  "op_metrics",
  {
    day: date("day", { mode: "string" }).notNull(),
    operation: text("operation").notNull(),
    outcome: text("outcome").notNull(),
    count: integer("count").notNull().default(0),
    totalMs: bigint("total_ms", { mode: "number" }).notNull().default(0),
    maxMs: integer("max_ms").notNull().default(0),
    /** Of `count`, how many took 5 seconds or more. */
    slow: integer("slow").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.day, t.operation, t.outcome] })],
);

/**
 * One row per write a person asked for once (one press of Save, Sync or Import), so that the same
 * request sent again (a retry after a lost connection, a second tap) returns the first result
 * instead of doing the work twice. Kept for a day.
 */
export const idempotencyKeys = pgTable(
  "idempotency_keys",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    operation: text("operation").notNull(),
    /** What the request asked for (a hash): the same key with different details is refused, never replayed. */
    requestHash: text("request_hash"),
    /** null while the first request is still running. */
    result: jsonb("result"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.key] }), index("idempotency_keys_created").on(t.createdAt)],
);

/**
 * Who may write a playlist to the music service right now (src/server/write-lease.ts): one writer
 * per playlist at a time, so a Sync and a scheduled refresh never interleave their reads and
 * writes. A lease ends when its holder releases it, or at expires_at if the holder died (a
 * serverless function cut off at its time limit).
 */
export const playlistWriteLeases = pgTable("playlist_write_leases", {
  playlistId: uuid("playlist_id")
    .primaryKey()
    .references(() => playlists.id, { onDelete: "cascade" }),
  holder: text("holder").notNull(),
  operation: text("operation").notNull(),
  expiresAt: ts("expires_at").notNull(),
});
