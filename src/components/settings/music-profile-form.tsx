"use client";

import * as React from "react";
import { X } from "lucide-react";
import type { PreferenceProfile, PreferenceSet } from "@/curation/preferences/profile";
import { deleteMusicProfileAction, resetMusicProfileAction, saveMusicProfileAction } from "@/server/actions/music-profile";
import { Button } from "@/components/ui/button";
import { Label, Select, Switch } from "@/components/ui/field";
import { plural } from "@/lib/format";

/*
  The music profile (curation v2): every entry the person set or gave through "not for me", shown
  in full, with correct, switch off, reset and delete. "Everywhere" applies to every request; a
  situation's entries ("focus", "workout") apply only to requests in that situation.
*/

type Option = { id: string; label: string };

const empty = (): PreferenceSet => ({ favourGenres: [], avoidGenres: [], avoidArtists: [], avoidRecordings: [], discovery: null, maxPerArtist: null, explicit: null });

export function MusicProfileForm({ initial, genres, contexts }: { initial: PreferenceProfile | null; genres: Option[]; contexts: Option[] }) {
  const [p, setP] = React.useState<PreferenceProfile>(initial ?? { enabled: true, permanent: empty(), contexts: {}, version: 1 });
  const [stored, setStored] = React.useState(initial !== null);
  const [ctx, setCtx] = React.useState(contexts[0]?.id ?? "");
  const [busy, setBusy] = React.useState(false);
  const [msg, setMsg] = React.useState<{ ok: boolean; text: string } | null>(null);
  const label = (id: string) => genres.find((g) => g.id === id)?.label ?? id;

  const updateSet = (key: "permanent" | string, fn: (s: PreferenceSet) => PreferenceSet) =>
    setP((x) => (key === "permanent" ? { ...x, permanent: fn(x.permanent) } : { ...x, contexts: { ...x.contexts, [key]: fn(x.contexts[key] ?? empty()) } }));

  const act = async (fn: () => Promise<{ ok: true; data: PreferenceProfile | null } | { ok: false; error: string }>, done: string) => {
    setBusy(true);
    setMsg(null);
    const res = await fn();
    setBusy(false);
    if (!res.ok) return setMsg({ ok: false, text: res.error });
    if (res.data) {
      setP(res.data);
      setStored(true);
    } else {
      setP({ enabled: true, permanent: empty(), contexts: {}, version: 1 });
      setStored(false);
    }
    setMsg({ ok: true, text: done });
  };

  return (
    <div className="mt-3 flex flex-col gap-5">
      <Switch id="profile-on" checked={p.enabled} onChange={(v) => setP({ ...p, enabled: v })} label="Use my music profile" description="Off: new playlists and refreshes ignore everything below. What you ask for in a request always comes first either way." />

      <fieldset className="flex flex-col gap-3" disabled={busy}>
        <legend className="text-sm font-medium text-fg">Everywhere</legend>
        <SetEditor idPrefix="perm" set={p.permanent} genres={genres} label={label} onChange={(fn) => updateSet("permanent", fn)} />
      </fieldset>

      {contexts.length ? (
        <fieldset className="flex flex-col gap-3 border-t border-border pt-4" disabled={busy}>
          <legend className="sr-only">For a situation</legend>
          <div className="max-w-xs">
            <Label htmlFor="profile-ctx">For a situation</Label>
            <Select id="profile-ctx" value={ctx} onChange={(e) => setCtx(e.target.value)}>
              {contexts.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                  {p.contexts[c.id] ? " (set)" : ""}
                </option>
              ))}
            </Select>
          </div>
          {ctx ? <SetEditor idPrefix={`ctx-${ctx}`} set={p.contexts[ctx] ?? empty()} genres={genres} label={label} onChange={(fn) => updateSet(ctx, fn)} /> : null}
        </fieldset>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" size="sm" busy={busy} onClick={() => act(() => saveMusicProfileAction(p), "Saved.")}>
          Save
        </Button>
        <Button size="sm" disabled={busy} onClick={() => act(() => resetMusicProfileAction(), "Every entry was cleared.")}>
          Reset
        </Button>
        {stored ? (
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => act(() => deleteMusicProfileAction(), "Your music profile was deleted.")}>
            Delete profile
          </Button>
        ) : null}
        {msg ? (
          <p role={msg.ok ? "status" : "alert"} className={msg.ok ? "text-sm text-good" : "text-sm text-bad"}>
            {msg.text}
          </p>
        ) : null}
      </div>
    </div>
  );
}

function SetEditor({ idPrefix, set, genres, label, onChange }: { idPrefix: string; set: PreferenceSet; genres: Option[]; label: (id: string) => string; onChange: (fn: (s: PreferenceSet) => PreferenceSet) => void }) {
  const add = (key: "favourGenres" | "avoidGenres", id: string) => {
    if (!id) return;
    const other = key === "favourGenres" ? "avoidGenres" : "favourGenres";
    onChange((s) => ({ ...s, [key]: s[key].includes(id) ? s[key] : [...s[key], id].slice(0, 30), [other]: s[other].filter((g) => g !== id) }));
  };
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {(["favourGenres", "avoidGenres"] as const).map((key) => (
        <div key={key}>
          <Label htmlFor={`${idPrefix}-${key}`}>{key === "favourGenres" ? "Styles to lean towards" : "Styles to avoid"}</Label>
          <Select id={`${idPrefix}-${key}`} value="" onChange={(e) => add(key, e.target.value)}>
            <option value="">Add a style…</option>
            {genres.map((g) => (
              <option key={g.id} value={g.id}>
                {g.label}
              </option>
            ))}
          </Select>
          <Chips items={set[key].map((id) => ({ id, label: label(id) }))} removeLabel={(l) => `Remove ${l}`} onRemove={(id) => onChange((s) => ({ ...s, [key]: s[key].filter((g) => g !== id) }))} />
        </div>
      ))}
      <div>
        <p className="text-sm font-medium text-fg-muted">Artists to avoid</p>
        {set.avoidArtists.length ? (
          <Chips items={set.avoidArtists.map((a) => ({ id: a.mbid, label: a.name }))} removeLabel={(l) => `Stop avoiding ${l}`} onRemove={(id) => onChange((s) => ({ ...s, avoidArtists: s.avoidArtists.filter((a) => a.mbid !== id) }))} />
        ) : (
          <p className="mt-1 text-sm text-fg-subtle">None. “Less of this artist” on a track adds one.</p>
        )}
      </div>
      <div>
        <p className="text-sm font-medium text-fg-muted">Tracks marked “not for me”</p>
        <div className="mt-1 flex items-center gap-2">
          <span className="text-sm text-fg-subtle">{set.avoidRecordings.length ? plural(set.avoidRecordings.length, "track") : "None"}</span>
          {set.avoidRecordings.length ? (
            <Button variant="ghost" size="sm" onClick={() => onChange((s) => ({ ...s, avoidRecordings: [] }))}>
              Clear
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function Chips({ items, onRemove, removeLabel }: { items: Option[]; onRemove: (id: string) => void; removeLabel: (label: string) => string }) {
  if (!items.length) return null;
  return (
    <ul className="mt-2 flex flex-wrap gap-2">
      {items.map((it) => (
        <li key={it.id} className="flex h-8 items-center gap-1 rounded-md border border-border-strong pl-2.5 pr-1 text-sm text-fg-muted">
          {it.label}
          <button type="button" aria-label={removeLabel(it.label)} onClick={() => onRemove(it.id)} className="inline-flex h-6 w-6 items-center justify-center rounded-sm text-fg-subtle hover:text-fg">
            <X size={13} aria-hidden />
          </button>
        </li>
      ))}
    </ul>
  );
}
