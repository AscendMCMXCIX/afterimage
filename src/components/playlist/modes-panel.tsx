"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import type { PlaylistItem } from "@/lib/playlist-types";
import { trackKey } from "@/engine/track-text";
import { applyProposalAction, proposeChangeAction, type Proposal } from "@/server/actions/playlists";
import { Button } from "@/components/ui/button";
import { Range } from "@/components/ui/field";
import { Artwork, Badge, Notice } from "@/components/ui/misc";
import { formatTrackTime, plural } from "@/lib/format";
import { cn } from "@/lib/cn";

/*
  The three modification modes. Each one first produces a proposal; the user sees exactly what
  would change (added, removed, reordered) and then applies it to this playlist or keeps the
  original and saves the result as a new playlist.
*/

type Mode = Proposal["mode"];

const MODES: { id: Mode; title: string; body: string }[] = [
  { id: "preserve", title: "Preserve and optimise", body: "Keeps every track and improves the order for smoother transitions and a better energy arc. Pinned tracks stay in place." },
  { id: "smart", title: "Smart refresh", body: "Swaps a share of the tracks for new ones in the same direction. Locked tracks stay, and recently removed tracks aren't brought back." },
  { id: "rebuild", title: "Full rebuild", body: "Builds a substantially new selection with the same identity and length. Locked tracks stay." },
];

export function ModesPanel({ playlistId, origin, linked }: { playlistId: string; origin: "generated" | "imported"; linked: boolean }) {
  const router = useRouter();
  const [mode, setMode] = React.useState<Mode>("smart");
  const [rotation, setRotation] = React.useState(15);
  const [busy, setBusy] = React.useState(false);
  const [applying, setApplying] = React.useState<"this" | "new" | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [proposal, setProposal] = React.useState<Proposal | null>(null);
  const [applied, setApplied] = React.useState<string | null>(null);

  const propose = async () => {
    setBusy(true);
    setError(null);
    setApplied(null);
    const res = await proposeChangeAction({ id: playlistId, mode, rotationPercent: rotation });
    setBusy(false);
    if (!res.ok) return setError(res.error);
    setProposal(res.data);
    requestAnimationFrame(() => document.getElementById("proposal")?.scrollIntoView({ block: "start", behavior: "smooth" }));
  };

  const apply = async (target: "this" | "new") => {
    if (!proposal) return;
    setApplying(target);
    setError(null);
    const res = await applyProposalAction({ id: playlistId, baseVersion: proposal.baseVersion, mode: proposal.mode, items: proposal.items, target, curation: proposal.curation });
    setApplying(null);
    if (!res.ok) return setError(res.error);
    setProposal(null);
    if (target === "new") {
      router.push(`/playlists/${res.data.id}?saved=1`);
      return;
    }
    setApplied(linked ? `Applied as version ${res.data.version}. Use “Sync to Spotify” to update the playlist there.` : `Applied as version ${res.data.version}.`);
    router.refresh();
  };

  const preferNew = origin === "imported";

  return (
    <div className="flex flex-col gap-5">
      <fieldset className="grid gap-3 md:grid-cols-3">
        <legend className="sr-only">Mode</legend>
        {MODES.map((m) => (
          <label key={m.id} className={cn("panel flex cursor-pointer flex-col gap-1.5 p-4 transition-colors", mode === m.id ? "border-accent" : "hover:border-border-strong")}>
            <span className="flex items-center gap-2">
              <input type="radio" name="mode" value={m.id} checked={mode === m.id} onChange={() => setMode(m.id)} className="accent-[var(--color-accent-fill)]" />
              <span className="text-sm font-semibold text-fg">{m.title}</span>
            </span>
            <span className="text-sm text-fg-subtle">{m.body}</span>
          </label>
        ))}
      </fieldset>

      <div className="panel flex flex-col gap-4 p-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="sm:w-80">{mode === "smart" ? <Range id="rotation" label="Share of tracks to swap" min={5} max={60} step={5} value={rotation} onChange={setRotation} display={`${rotation}%`} /> : <p className="text-sm text-fg-subtle">{mode === "preserve" ? "No tracks are added or removed." : "Expect most tracks to change; at most a quarter stay unless locked."}</p>}</div>
        <Button variant="primary" onClick={propose} busy={busy} data-testid="propose">
          Preview changes
        </Button>
      </div>

      {error ? (
        <p role="alert" className="text-sm text-bad">
          {error}
        </p>
      ) : null}
      {applied ? <Notice tone="good">{applied}</Notice> : null}

      {proposal ? (
        <section id="proposal" aria-labelledby="proposal-title" className="flex scroll-mt-24 flex-col gap-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 id="proposal-title" className="text-md font-semibold text-fg">
                Proposed changes
              </h2>
              <p className="tabular mt-0.5 text-sm text-fg-subtle">
                {plural(proposal.diff.added, "added track", "added tracks")} · {plural(proposal.diff.removed, "removed track", "removed tracks")} · {proposal.diff.moved} moved · {proposal.diff.kept} kept
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant={preferNew ? "primary" : "secondary"} busy={applying === "new"} disabled={applying !== null} onClick={() => apply("new")}>
                Save as new playlist
              </Button>
              <Button variant={preferNew ? "secondary" : "primary"} busy={applying === "this"} disabled={applying !== null} onClick={() => apply("this")} data-testid="apply-this">
                Apply to this playlist
              </Button>
            </div>
          </div>
          {proposal.notes.length ? (
            <ul className="list-disc space-y-1 pl-5 text-sm text-fg-subtle">
              {proposal.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          ) : null}
          {preferNew ? <p className="text-xs text-fg-subtle">Saving as a new playlist keeps your original exactly as it is.</p> : null}
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,20rem)]">
            <ProposedList items={proposal.items} added={new Set(proposal.addedKeys)} />
            {proposal.removedItems.length ? (
              <div>
                <h3 className="label-text mb-2">Removed</h3>
                <ul className="panel divide-y divide-border p-0">
                  {proposal.removedItems.map((it) => (
                    <li key={it.track.id} className="flex items-center gap-3 px-3 py-2 opacity-75">
                      <Artwork src={it.track.album.imageUrl} alt="" size={32} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm text-fg-muted line-through decoration-fg-subtle/60">{it.track.title}</p>
                        <p className="truncate text-xs text-fg-subtle">{it.track.artists.map((a) => a.name).join(", ")}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        </section>
      ) : null}
    </div>
  );
}

function ProposedList({ items, added }: { items: PlaylistItem[]; added: Set<string> }) {
  return (
    <div className="min-w-0">
      <h3 className="label-text mb-2">New order</h3>
      <ol className="panel divide-y divide-border p-0">
        {items.map((it, i) => {
          const isNew = added.has(trackKey(it.track));
          return (
            <li key={it.track.id} className={cn("flex items-center gap-3 px-3 py-2", isNew && "bg-accent/5")}>
              <span className="tabular w-6 shrink-0 text-right text-xs text-fg-subtle">{i + 1}</span>
              <Artwork src={it.track.album.imageUrl} alt="" size={32} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm text-fg">{it.track.title}</p>
                <p className="truncate text-xs text-fg-subtle">{it.track.artists.map((a) => a.name).join(", ")}</p>
              </div>
              {isNew ? <Badge tone="accent">New</Badge> : null}
              {it.locked ? <Badge>Locked</Badge> : null}
              <span className="tabular hidden w-10 text-right text-xs text-fg-subtle sm:block">{formatTrackTime(it.track.durationMs)}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
