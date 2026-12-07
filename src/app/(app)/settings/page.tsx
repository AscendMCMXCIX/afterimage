import type { Metadata } from "next";
import Link from "next/link";
import { desc, eq } from "drizzle-orm";
import { requirePageUser } from "@/server/auth/guards";
import { db, schema } from "@/server/db";
import { pageContext } from "@/server/page-context";
import { managedPlaylistCount, savedPlaylistCount, usageInLastDay } from "@/server/allowances";
import { plural } from "@/lib/format";
import { PageHeader } from "@/components/ui/misc";
import { buttonClass } from "@/components/ui/button";
import { PreferencesForm } from "@/components/settings/preferences-form";
import { FeedbackList } from "@/components/settings/feedback-list";
import { DangerZone } from "@/components/settings/danger-zone";
import { MusicProfileForm } from "@/components/settings/music-profile-form";
import { getFeatureFlags } from "@/server/settings";
import { CONTEXT_LABELS, loadPreferences } from "@/server/curation/engine";
import { GENRES } from "@/engine/genres";

export const metadata: Metadata = { title: "Account" };

export default async function SettingsPage() {
  const user = await requirePageUser("/settings");
  const ctx = await pageContext();
  const allowance = ctx.allowance;
  const [saved, managed, generatedToday, feedback, flags, musicProfile] = await Promise.all([
    savedPlaylistCount(user.id),
    managedPlaylistCount(user.id),
    usageInLastDay({ userId: user.id }, "generate"),
    db().select({ id: schema.feedback.id, kind: schema.feedback.kind, label: schema.feedback.label, createdAt: schema.feedback.createdAt }).from(schema.feedback).where(eq(schema.feedback.userId, user.id)).orderBy(desc(schema.feedback.createdAt)).limit(200),
    getFeatureFlags(),
    loadPreferences(user.id),
  ]);
  const genreOptions = GENRES.map((g) => ({ id: g.id, label: g.label })).sort((a, b) => a.label.localeCompare(b.label));
  const contextOptions = Object.entries(CONTEXT_LABELS).map(([id, label]) => ({ id, label: label.charAt(0).toUpperCase() + label.slice(1) }));
  const limits = allowance.limits;
  const providerName = ctx.provider === "demo" ? "Demo library" : "Spotify";
  const usage = [
    { label: "Saved playlists", used: saved, max: limits.savedPlaylists },
    { label: "Automated playlists", used: managed, max: limits.managedPlaylists },
    { label: "Generations today", used: generatedToday, max: limits.generationsPerDay },
  ];

  return (
    <>
      <PageHeader title="Account" />
      <div className="grid gap-5 lg:grid-cols-2">
        <section className="panel p-4 sm:p-5" aria-labelledby="conn">
          <h2 id="conn" className="label-text">
            Connection
          </h2>
          <div className="mt-3 flex items-center gap-3">
            {user.avatarUrl ? <img src={user.avatarUrl} alt="" width={40} height={40} referrerPolicy="no-referrer" className="h-10 w-10 rounded-full object-cover" /> : <span aria-hidden className="h-10 w-10 rounded-full bg-surface-3" />}
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-fg">{user.displayName}</p>
              <p className="text-xs text-fg-subtle">{ctx.connection ? (ctx.connection.status === "active" ? `Connected to ${providerName}` : `${providerName} needs reconnecting`) : `Not connected to ${providerName}`}</p>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            {ctx.provider === "spotify" ? (
              <a href="/api/auth/spotify?next=/settings&switch=1" className={buttonClass("secondary", "sm")}>
                {ctx.connection?.status === "active" ? "Reconnect or switch account" : "Reconnect Spotify"}
              </a>
            ) : null}
            <form action="/api/auth/signout" method="post">
              <button className={buttonClass("ghost", "sm")}>Sign out</button>
            </form>
          </div>
          <p className="mt-3 text-xs text-fg-subtle">AFTERIMAGE can read your own and collaborative playlists and create or change playlists. It never reads your listening history.</p>
        </section>

        <section className="panel p-4 sm:p-5" aria-labelledby="usage">
          <h2 id="usage" className="label-text">
            Usage
          </h2>
          {allowance.unlimited ? (
            <p className="mt-3 text-sm text-fg-subtle">The owner account has no limits.</p>
          ) : (
            <dl className="mt-3 grid gap-3">
              {usage.map((u) => (
                <div key={u.label} className="grid grid-cols-[1fr_auto] text-sm">
                  <dt className="text-fg-muted">{u.label}</dt>
                  <dd className="tabular text-fg">
                    {u.used} / {u.max}
                  </dd>
                  {/* A second <dd> for the bar keeps the list valid (a <dl> group holds only <dt>/<dd>). */}
                  <dd aria-hidden className="col-span-2 mt-1 h-1 rounded-full bg-surface-3">
                    <div className="h-1 rounded-full bg-accent/70" style={{ width: `${Math.min(100, u.max ? (u.used / u.max) * 100 : 0)}%` }} />
                  </dd>
                </div>
              ))}
              <div className="flex justify-between text-sm">
                <dt className="text-fg-muted">Refreshes</dt>
                <dd className="text-fg">{limits.automationFrequency === "daily" ? "Daily or weekly" : limits.automationFrequency === "weekly" ? "Weekly" : "Off"}</dd>
              </div>
            </dl>
          )}
          {allowance.unlimited ? null : <p className="mt-4 text-xs text-fg-subtle">Everyone has the same features and limits. The limits keep AFTERIMAGE running smoothly and protect the Spotify allowance everyone shares; daily counts reset over a rolling 24 hours.</p>}
        </section>

        <section className="panel p-4 sm:p-5" aria-labelledby="prefs">
          <h2 id="prefs" className="label-text">
            Preferences
          </h2>
          <PreferencesForm initial={{ explicit: user.preferences.explicit ?? "allow", defaultDurationMin: user.preferences.defaultDurationMin ?? 60, defaultRotationPercent: user.preferences.defaultRotationPercent ?? 15 }} maxDurationMinutes={limits.maxDurationMinutes} />
        </section>

        {flags.curationV2 || musicProfile ? (
          <section className="panel p-4 sm:p-5 lg:col-span-2" aria-labelledby="music-profile">
            <h2 id="music-profile" className="label-text">
              Music profile
            </h2>
            <p className="mt-1 max-w-2xl text-sm text-fg-subtle">Only what you set here or tell AFTERIMAGE with “not for me”. It is never built from your Spotify listening, playlists or library.</p>
            <MusicProfileForm initial={musicProfile} genres={genreOptions} contexts={contextOptions} />
          </section>
        ) : null}

        <section className="panel p-4 sm:p-5" aria-labelledby="fb">
          <h2 id="fb" className="label-text">
            Avoided tracks and artists
          </h2>
          <p className="mt-1 text-sm text-fg-subtle">{feedback.length ? `${plural(feedback.length, "item")} you marked “not for me” or “less of this artist”.` : "Nothing yet. Use a track's menu to tell AFTERIMAGE what to avoid."}</p>
          <FeedbackList items={feedback.map((f) => ({ id: f.id, kind: f.kind, label: f.label }))} />
        </section>

        <section className="panel p-4 sm:p-5 lg:col-span-2" aria-labelledby="data">
          <h2 id="data" className="label-text">
            Your data
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-fg-subtle">
            Download everything AFTERIMAGE stores about you as a JSON file. Read how data is used and kept in the <Link href="/legal/privacy" className="underline">Privacy Policy</Link>.
          </p>
          <p className="mt-2 max-w-2xl text-sm text-fg-subtle">
            Accounts unused for 12 months are deleted, after a further 30 days in which any visit cancels it. <Link href="/legal/data#retention" className="underline">Retention</Link>
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <a href="/api/account/export" className={buttonClass("secondary", "sm")} download>
              Download my data
            </a>
          </div>
          <DangerZone isOwner={user.role === "owner"} providerName={providerName} />
        </section>
      </div>
    </>
  );
}
