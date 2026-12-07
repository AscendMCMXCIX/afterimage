"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { refreshNowAction, saveAutomationAction, setAutomationPausedAction } from "@/server/actions/automation";
import { WEEKDAYS, describeSchedule, nextRun } from "@/lib/schedule";
import { formatDateTime } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { OpStatus } from "@/components/ui/op-status";
import { useOperation } from "@/components/ui/use-operation";
import { Input, Label, Range, Segmented, Select, Switch } from "@/components/ui/field";
import { Badge, Notice } from "@/components/ui/misc";
import { cn } from "@/lib/cn";

/*
  Automatic refreshes for one playlist: how often, on which days, at what local time, how much
  rotates, and what to do if the playlist was edited elsewhere. Runs happen on the server on
  schedule; the site doesn't need to be open. "Refresh now" queues one run straight away.
*/

export interface AutomationView {
  enabled: boolean;
  paused: boolean;
  frequency: "daily" | "weekly";
  daysOfWeek: number[];
  timeOfDay: string;
  timezone: string;
  rotationPercent: number;
  onExternalChange: "adopt" | "skip";
  nextRunAt: string | null;
  lastRunAt: string | null;
  lastStatus: string | null;
}

function timeZones(current: string): string[] {
  let zones: string[] = [];
  try {
    zones = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone") ?? [];
  } catch {
    zones = [];
  }
  if (!zones.includes("UTC")) zones = ["UTC", ...zones];
  if (!zones.includes(current)) zones = [current, ...zones];
  return zones;
}

export function AutomationPanel({ playlistId, linked, automation, fastest, userTimezone }: { playlistId: string; linked: boolean; automation: AutomationView | null; /** The fastest schedule the usage limits allow. */ fastest: "none" | "weekly" | "daily"; userTimezone: string }) {
  const router = useRouter();
  const [enabled, setEnabled] = React.useState(automation?.enabled ?? true);
  const [frequency, setFrequency] = React.useState<"daily" | "weekly">(automation?.frequency ?? "weekly");
  const [days, setDays] = React.useState<number[]>(automation?.daysOfWeek ?? [1]);
  const [time, setTime] = React.useState(automation?.timeOfDay ?? "07:00");
  const [tz, setTz] = React.useState(automation?.timezone ?? userTimezone);
  const [rotation, setRotation] = React.useState(automation?.rotationPercent ?? 15);
  const [onExternal, setOnExternal] = React.useState<"adopt" | "skip">(automation?.onExternalChange ?? "adopt");
  // One operation per control, so a slow "Refresh now" never locks Save or Pause.
  const saveOp = useOperation<{ nextRunAt: string | null }>();
  const pauseOp = useOperation<null>();
  const nowOp = useOperation<{ queued: boolean }>({ slowAfterMs: 8000 });
  // What each press asked for, so its confirmation describes that press (not later edits).
  const [saved, setSaved] = React.useState<{ enabled: boolean; tz: string }>({ enabled: true, tz: userTimezone });
  const [pausing, setPausing] = React.useState(false);
  const [limitNote, setLimitNote] = React.useState<string | null>(null);

  // First set-up: suggest the browser's time zone if the account has none yet.
  React.useEffect(() => {
    if (automation || userTimezone !== "UTC") return;
    try {
      const local = Intl.DateTimeFormat().resolvedOptions().timeZone;
      // Reads the browser's zone once after hydration (it isn't known on the server).
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (local) setTz(local);
    } catch {
      // keep UTC
    }
  }, [automation, userTimezone]);

  const zones = React.useMemo(() => timeZones(tz), [tz]);
  const weeklyOnly = fastest === "weekly";
  const unavailable = fastest === "none";
  const schedule = { frequency, daysOfWeek: frequency === "daily" ? [0, 1, 2, 3, 4, 5, 6] : days, timeOfDay: time, timezone: tz };
  const validTime = /^([01]\d|2[0-3]):[0-5]\d$/.test(time);
  const preview = enabled && validTime && schedule.daysOfWeek.length ? nextRun(schedule, new Date()) : null;

  const toggleDay = (d: number) => {
    if (weeklyOnly) return setDays([d]);
    setDays((xs) => (xs.includes(d) ? (xs.length > 1 ? xs.filter((x) => x !== d) : xs) : [...xs, d].sort()));
  };

  const save = () => {
    if (saveOp.busy) return;
    const press = { enabled, tz };
    setSaved(press);
    void saveOp.run(() => saveAutomationAction({ playlistId, settings: { enabled, ...schedule, rotationPercent: rotation, onExternalChange: onExternal } }), { onSuccess: () => router.refresh() });
  };

  const pause = (paused: boolean) => {
    if (pauseOp.busy) return;
    setPausing(paused);
    void pauseOp.run(() => setAutomationPausedAction({ playlistId, paused }), { onSuccess: () => router.refresh() });
  };

  const refreshNow = () => {
    void nowOp.run(() => refreshNowAction({ playlistId }), { onSuccess: () => router.refresh() });
  };

  const savedText = saveOp.data !== undefined ? (saved.enabled && saveOp.data.nextRunAt ? `Saved. Next refresh ${formatDateTime(saveOp.data.nextRunAt, saved.tz)}.` : "Saved. Automatic refreshes are off.") : undefined;
  const nowText = nowOp.data !== undefined ? (nowOp.data.queued ? "Refresh started. The result appears under History." : "A refresh is already queued for this playlist.") : undefined;

  if (!linked) {
    return (
      <Notice tone="info" title="Save to Spotify first">
        Automatic refreshes update the playlist on Spotify, so it needs to be saved there first. Use “Save to Spotify” above.
      </Notice>
    );
  }
  if (unavailable) {
    return <Notice tone="info">Automatic refreshes are turned off on this server right now.</Notice>;
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_18rem]">
      <div className="panel flex flex-col gap-5 p-4 sm:p-5">
        <Switch id="auto-enabled" label="Refresh automatically" description="Runs on AFTERIMAGE's servers; you don't need to have the site open." checked={enabled} onChange={setEnabled} />

        {/* A disabled fieldset turns every control in it off for keyboards and screen readers too. */}
        <fieldset disabled={!enabled} className={cn("flex min-w-0 flex-col gap-5", !enabled && "opacity-50")}>
          <legend className="sr-only">Schedule</legend>
          <div className="grid gap-2">
            <span className="text-sm font-medium text-fg-muted">How often</span>
            <Segmented
              label="How often"
              value={frequency}
              onChange={(v) => {
                if (v === "daily" && weeklyOnly) return setLimitNote("Automatic refreshes are limited to one day a week on this server right now.");
                setLimitNote(null);
                setFrequency(v);
              }}
              options={[
                { value: "weekly", label: "Weekly" },
                { value: "daily", label: "Daily" },
              ]}
            />
            {limitNote ? (
              <p role="alert" className="text-sm text-bad">
                {limitNote}
              </p>
            ) : null}
          </div>

          {frequency === "weekly" ? (
            <fieldset>
              <legend className="mb-2 text-sm font-medium text-fg-muted">{weeklyOnly ? "Day" : "Days"}</legend>
              <div className="flex flex-wrap gap-1.5">
                {WEEKDAYS.map((d, i) => (
                  <button key={d} type="button" aria-pressed={days.includes(i)} onClick={() => toggleDay(i)} className={cn("h-9 w-12 rounded-md border text-sm transition-colors", days.includes(i) ? "border-accent bg-accent/10 text-fg" : "border-border-strong text-fg-subtle hover:text-fg")}>
                    {d}
                  </button>
                ))}
              </div>
            </fieldset>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor="auto-time">Time</Label>
              <Input id="auto-time" type="time" value={time} onChange={(e) => setTime(e.target.value)} step={300} required />
            </div>
            <div>
              <Label htmlFor="auto-tz">Time zone</Label>
              <Select id="auto-tz" value={tz} onChange={(e) => setTz(e.target.value)}>
                {zones.map((z) => (
                  <option key={z} value={z}>
                    {z.replace(/_/g, " ")}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <Range id="auto-rotation" label="Share of tracks swapped each time" min={5} max={60} step={5} value={rotation} onChange={setRotation} display={`${rotation}%`} describe="Locked tracks never rotate out, and tracks removed in the last 90 days aren't brought back." />

          <fieldset>
            <legend className="mb-2 text-sm font-medium text-fg-muted">If the playlist was edited on Spotify</legend>
            <div className="flex flex-col gap-2">
              {[
                { v: "adopt" as const, t: "Keep my edits and refresh from there", b: "Your changes become the new starting point." },
                { v: "skip" as const, t: "Skip that refresh", b: "Nothing is changed until the next scheduled run." },
              ].map((o) => (
                <label key={o.v} className={cn("flex cursor-pointer gap-3 rounded-panel border p-3", onExternal === o.v ? "border-accent bg-accent/5" : "border-border-strong")}>
                  <input type="radio" name="external" checked={onExternal === o.v} onChange={() => setOnExternal(o.v)} className="mt-1 accent-[var(--color-accent-fill)]" />
                  <span>
                    <span className="block text-sm font-medium text-fg">{o.t}</span>
                    <span className="block text-sm text-fg-subtle">{o.b}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        </fieldset>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
          <p className="text-sm text-fg-subtle">{enabled && validTime ? describeSchedule(schedule) : enabled ? "Enter a valid time." : "Automatic refreshes are off."}</p>
          <Button variant="primary" onClick={save} busy={saveOp.busy} disabled={enabled && !validTime} data-testid="automation-save">
            Save schedule
          </Button>
        </div>
        <OpStatus op={saveOp} working="Saving…" done={savedText} />
      </div>

      <aside className="flex flex-col gap-4">
        <div className="panel flex flex-col gap-3 p-4">
          <h2 className="label-text">Status</h2>
          {automation?.enabled ? (
            <>
              <div className="flex items-center gap-2">{automation.paused ? <Badge tone="warn">Paused</Badge> : <Badge tone="accent">On</Badge>}</div>
              <dl className="grid gap-2 text-sm">
                <div>
                  <dt className="text-fg-subtle">Next refresh</dt>
                  <dd className="text-fg">{automation.paused ? "Paused" : automation.nextRunAt ? formatDateTime(automation.nextRunAt, automation.timezone) : "Not scheduled"}</dd>
                </div>
                {automation.lastRunAt ? (
                  <div>
                    <dt className="text-fg-subtle">Last run</dt>
                    <dd className="text-fg">{formatDateTime(automation.lastRunAt, automation.timezone)}</dd>
                  </div>
                ) : null}
                {automation.lastStatus ? (
                  <div>
                    <dt className="text-fg-subtle">Last result</dt>
                    <dd className="text-fg-muted">{automation.lastStatus}</dd>
                  </div>
                ) : null}
              </dl>
              <Button size="sm" onClick={() => pause(!automation.paused)} busy={pauseOp.busy}>
                {automation.paused ? "Resume" : "Pause"}
              </Button>
              <OpStatus op={pauseOp} working={pausing ? "Pausing…" : "Resuming…"} done={pausing ? "Paused. Nothing will change until you resume." : "Resumed."} />
            </>
          ) : (
            <p className="text-sm text-fg-subtle">{preview ? `If saved now, the first refresh would be ${formatDateTime(preview.toISOString(), tz)}.` : "Not set up yet."}</p>
          )}
        </div>
        <div className="panel flex flex-col gap-2 p-4">
          <h2 className="label-text">Refresh now</h2>
          <p className="text-sm text-fg-subtle">Runs one refresh straight away with the saved settings and updates the playlist on Spotify.</p>
          <Button size="sm" onClick={refreshNow} busy={nowOp.busy} data-testid="refresh-now">
            Refresh now
          </Button>
          <OpStatus op={nowOp} working="Refreshing. This can take up to half a minute…" slow="Still refreshing. It carries on even if you leave this page…" done={nowText} allowCancel />
        </div>
        {weeklyOnly ? <p className="px-1 text-xs text-fg-subtle">Automatic refreshes are limited to one day a week on this server right now.</p> : null}
      </aside>
    </div>
  );
}
