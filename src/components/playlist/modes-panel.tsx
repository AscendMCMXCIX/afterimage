"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import type { AdvancedControls, PlaylistItem, Reference } from "@/lib/playlist-types";
import { trackKey } from "@/engine/track-text";
import { applyProposalAction, proposeChangeAction, proposeFromChatGptAction, type Proposal } from "@/server/actions/playlists";
import { withBaseRefs } from "@/lib/item-refs";
import { buildBrief } from "@/lib/creative/brief";
import { HandoffSteps } from "@/components/chatgpt/handoff-steps";
import { Button } from "@/components/ui/button";
import { OpStatus } from "@/components/ui/op-status";
import { useOperation } from "@/components/ui/use-operation";
import { useIntentKey } from "@/components/ui/use-intent-key";
import { Label, Range, Textarea } from "@/components/ui/field";
import { Artwork, Badge, Notice } from "@/components/ui/misc";
import { formatTrackTime, plural } from "@/lib/format";
import { cn } from "@/lib/cn";

/*
  The three modification modes. Each one first produces a proposal; the user sees exactly what
  would change (added, removed, reordered) and then applies it to this playlist or keeps the
  original and saves the result as a new playlist.
*/

type Mode = Proposal["mode"] | "chatgpt";

/** What the ChatGPT refresh may put in its request (src/lib/creative/brief.ts filters it again). */
export interface ChatGptRefreshInput {
  targetDurationMs: number;
  references: Reference[];
  advanced?: AdvancedControls;
  /** Tracks that are neither locked nor pinned. */
  swappable: number;
  demo: boolean;
}

const CHATGPT_MODE = { id: "chatgpt" as const, title: "Refresh with ChatGPT", body: "Ask ChatGPT in your own account for new tracks, paste its answer, and review the swap before anything changes." };

const MODES: { id: Mode; title: string; body: string }[] = [
  { id: "preserve", title: "Preserve and optimise", body: "Keeps every track and improves the order for smoother transitions and a better energy arc. Pinned tracks stay in place." },
  { id: "smart", title: "Smart refresh", body: "Swaps a share of the tracks for new ones in the same direction. Locked tracks stay, and recently removed tracks aren't brought back." },
  { id: "rebuild", title: "Full rebuild", body: "Builds a substantially new selection with the same identity and length. Locked tracks stay." },
];

export function ModesPanel({ playlistId, origin, linked, chatgpt }: { playlistId: string; origin: "generated" | "imported"; linked: boolean; chatgpt?: ChatGptRefreshInput }) {
  const router = useRouter();
  const [mode, setMode] = React.useState<Mode>("smart");
  const [rotation, setRotation] = React.useState(15);
  const [proposal, setProposal] = React.useState<Proposal | null>(null);
  const [applied, setApplied] = React.useState<string | null>(null);
  // The playlist changed after the preview was made: the preview is gone and has to be made again.
  const [stale, setStale] = React.useState(false);
  const [applying, setApplying] = React.useState<"this" | "new" | null>(null);
  // Preview reads Spotify and may rebuild the list: it can take a while, so say so early.
  const proposeOp = useOperation<Proposal>({ write: false, slowAfterMs: 8000 });
  const applyOp = useOperation<{ id: string; version: number }>({ slowAfterMs: 8000 });
  const intent = useIntentKey();
  const scrollToProposal = React.useRef(false);
  const [notes, setNotes] = React.useState("");
  const modes = chatgpt ? [...MODES, CHATGPT_MODE] : MODES;
  // The playlist's name stays out of the request: it may have come from Spotify (an import, or a copy of one).
  const brief = React.useMemo(
    () => (chatgpt ? buildBrief({ mode: "refresh", name: "", targetDurationMs: chatgpt.targetDurationMs, references: chatgpt.references, advanced: chatgpt.advanced, notes, replaceCount: Math.max(1, Math.round((chatgpt.swappable * rotation) / 100)), demo: chatgpt.demo }) : null),
    [chatgpt, notes, rotation],
  );

  // Switching to the ChatGPT app and back can make Safari reload the page: the ChatGPT panel, its
  // words and the share to swap come back as they were, so the request still matches the answer.
  const restored = React.useRef(false);
  React.useEffect(() => {
    if (!chatgpt) return;
    try {
      const raw = sessionStorage.getItem(chatStateKey(playlistId));
      if (raw) {
        const s = JSON.parse(raw) as { notes?: unknown; rotation?: unknown };
        // sessionStorage exists only in the browser, so this comes back once after hydration (as in Create).
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setMode("chatgpt");
        if (typeof s.notes === "string") setNotes(s.notes.slice(0, 300));
        if (typeof s.rotation === "number" && s.rotation >= 5 && s.rotation <= 60) setRotation(Math.round(s.rotation));
      }
    } catch {
      // ignore
    }
    restored.current = true;
    // Once, after hydration.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  React.useEffect(() => {
    if (!chatgpt || !restored.current) return;
    try {
      if (mode === "chatgpt") sessionStorage.setItem(chatStateKey(playlistId), JSON.stringify({ notes, rotation }));
      else sessionStorage.removeItem(chatStateKey(playlistId));
    } catch {
      // ignore
    }
  }, [chatgpt, mode, notes, rotation, playlistId]);

  React.useEffect(() => {
    if (!proposal || !scrollToProposal.current) return;
    scrollToProposal.current = false;
    document.getElementById("proposal")?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [proposal]);

  const propose = () => {
    if (applyOp.busy || proposeOp.busy) return;
    setApplied(null);
    setStale(false);
    applyOp.reset();
    void proposeOp.run(() => proposeChangeAction({ id: playlistId, mode, rotationPercent: rotation }), {
      onSuccess: (data) => {
        scrollToProposal.current = true;
        setProposal(data);
      },
    });
  };

  const proposeFromAnswer = (answer: string) => {
    if (applyOp.busy || proposeOp.busy) return;
    setApplied(null);
    setStale(false);
    applyOp.reset();
    void proposeOp.run(() => proposeFromChatGptAction({ id: playlistId, answer, rotationPercent: rotation }), {
      onSuccess: (data) => {
        try {
          sessionStorage.removeItem(chatAnswerKey(playlistId));
          sessionStorage.removeItem(chatStateKey(playlistId));
        } catch {
          // ignore
        }
        scrollToProposal.current = true;
        setProposal(data);
      },
    });
  };

  const apply = (target: "this" | "new") => {
    if (!proposal || proposeOp.busy || applyOp.busy) return;
    // One key per press of one choice on one preview; "Try again" after a lost answer reuses it.
    // Applied to this playlist, tracks kept from the version the preview started from go as
    // references to it (src/lib/item-refs.ts). A new playlist gets them whole: it doesn't depend on
    // that version still being kept.
    const items = target === "this" ? withBaseRefs(proposal.items, proposal.baseRefs) : proposal.items;
    const key = intent.keyFor({ baseVersion: proposal.baseVersion, mode: proposal.mode, items, curation: proposal.curation, remoteSnapshotId: proposal.remoteSnapshotId, baseSnapshotId: proposal.baseSnapshotId, target });
    setApplying(target);
    setApplied(null);
    void applyOp.run(() => applyProposalAction({ id: playlistId, baseVersion: proposal.baseVersion, mode: proposal.mode, items, target, curation: proposal.curation, remoteSnapshotId: proposal.remoteSnapshotId, baseSnapshotId: proposal.baseSnapshotId, idempotencyKey: key }), {
      onSuccess: (data) => {
        intent.settle({ ok: true });
        if (target === "new") {
          // The preview stays on screen, with the button working, until the new playlist opens.
          router.push(`/playlists/${data.id}?saved=1`);
          return;
        }
        setProposal(null);
        setApplied(linked ? `Applied as version ${data.version}. Use “Sync to Spotify” to update the playlist there.` : `Applied as version ${data.version}.`);
        router.refresh();
      },
      onError: (err) => {
        intent.settle({ ok: false, code: err.code });
        if (err.code === "conflict") {
          // Applying the same preview again would fail the same way: drop it and ask for a new one.
          setProposal(null);
          setStale(true);
          applyOp.reset();
          router.refresh();
        }
      },
    });
  };

  const preferNew = origin === "imported";

  return (
    <div className="flex flex-col gap-5">
      <fieldset className={cn("grid gap-3", chatgpt ? "sm:grid-cols-2 xl:grid-cols-4" : "md:grid-cols-3")}>
        <legend className="sr-only">Mode</legend>
        {modes.map((m) => (
          <label key={m.id} className={cn("panel flex cursor-pointer flex-col gap-1.5 p-4 transition-colors", mode === m.id ? "border-accent" : "hover:border-border-strong")}>
            <span className="flex items-center gap-2">
              <input type="radio" name="mode" value={m.id} checked={mode === m.id} onChange={() => setMode(m.id)} className="accent-[var(--color-accent-fill)]" />
              <span className="text-sm font-semibold text-fg">{m.title}</span>
            </span>
            <span className="text-sm text-fg-subtle">{m.body}</span>
          </label>
        ))}
      </fieldset>

      {mode === "chatgpt" && chatgpt && brief ? (
        <div className="panel flex flex-col gap-4 p-4" data-testid="chatgpt-refresh">
          <div className="sm:w-80">
            <Range id="rotation" label="Share of tracks to swap" min={5} max={60} step={5} value={rotation} onChange={setRotation} display={`${rotation}%`} />
          </div>
          <div>
            <Label htmlFor="chatgpt-notes" hint="Optional">
              In your words
            </Label>
            <Textarea id="chatgpt-notes" value={notes} onChange={(e) => setNotes(e.target.value.slice(0, 300))} rows={2} maxLength={300} placeholder={origin === "imported" ? "What this playlist is for, its style or mood" : "Anything to change this time"} />
            {origin === "imported" ? <p className="mt-1 text-xs text-fg-subtle">This playlist came from Spotify, so its name and tracks stay out of the request. Describe it here instead.</p> : null}
          </div>
          <HandoffSteps
            brief={brief}
            storageKey={chatAnswerKey(playlistId)}
            busy={proposeOp.busy}
            disabledReason={chatgpt.swappable === 0 ? "Every track is locked or pinned, so there is nothing to swap." : null}
            submitLabel={proposeOp.busy ? "Matching tracks…" : "Preview changes"}
            onSubmit={proposeFromAnswer}
            status={<OpStatus op={proposeOp} working="Finding ChatGPT's tracks on the music service…" slow="Still matching. This can take up to a minute…" allowCancel />}
          />
        </div>
      ) : (
        <div className="panel flex flex-col gap-4 p-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="sm:w-80">{mode === "smart" ? <Range id="rotation" label="Share of tracks to swap" min={5} max={60} step={5} value={rotation} onChange={setRotation} display={`${rotation}%`} /> : <p className="text-sm text-fg-subtle">{mode === "preserve" ? "No tracks are added or removed." : "Expect most tracks to change; at most a quarter stay unless locked."}</p>}</div>
          <Button variant="primary" onClick={propose} busy={proposeOp.busy} disabled={applyOp.busy} data-testid="propose">
            Preview changes
          </Button>
        </div>
      )}

      {mode === "chatgpt" ? null : <OpStatus op={proposeOp} working="Working out the changes…" slow="Still working out the changes. This can take up to a minute…" allowCancel />}
      {stale ? (
        <Notice tone="warn" title="The playlist changed since this preview">
          It was changed in another tab or by an automatic refresh, so nothing was applied. Preview again to start from the latest version.
        </Notice>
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
              <Button variant={preferNew ? "primary" : "secondary"} busy={applyOp.busy && applying === "new"} disabled={proposeOp.busy || (applyOp.busy && applying !== "new")} onClick={() => apply("new")}>
                Save as new playlist
              </Button>
              <Button variant={preferNew ? "secondary" : "primary"} busy={applyOp.busy && applying === "this"} disabled={proposeOp.busy || (applyOp.busy && applying !== "this")} onClick={() => apply("this")} data-testid="apply-this">
                Apply to this playlist
              </Button>
            </div>
          </div>
          <OpStatus op={applyOp} working={applying === "new" ? "Saving as a new playlist…" : "Applying to this playlist…"} allowCancel />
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

const chatAnswerKey = (playlistId: string) => `afterimage:refresh-chatgpt:${playlistId}`;
const chatStateKey = (playlistId: string) => `afterimage:refresh-chatgpt-state:${playlistId}`;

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
