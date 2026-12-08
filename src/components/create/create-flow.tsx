"use client";

import * as React from "react";
import { ChevronDown, X } from "lucide-react";
import type { AdvancedControls, ArtistRef, PlaylistDraft, ProviderId, Reference } from "@/lib/playlist-types";
import { parseText } from "@/engine/intent";
import { useRouter } from "next/navigation";
import type { SearchHit } from "@/server/actions/create";
import { getResult } from "@/lib/api-client";
import { cancelGeneration, generationRunning, getFinishedGeneration, getGenerationStage, resumeGeneration, runGeneration, subscribeGeneration, toStoredDraft } from "./generation-store";
import { buildBrief } from "@/lib/creative/brief";
import { HandoffSteps } from "@/components/chatgpt/handoff-steps";
import { STAGE_LABELS, STAGE_ORDER, type GenerationStage } from "@/lib/generation-stages";
import { useOperation } from "@/components/ui/use-operation";
import { OpStatus } from "@/components/ui/op-status";
import { Button } from "@/components/ui/button";
import { Input, Label, Segmented, Select, Switch, Textarea, Range } from "@/components/ui/field";
import { Artwork, Notice } from "@/components/ui/misc";
import { CatalogSearch } from "@/components/editor/catalog-search";
import { CREATE_FORM_STORAGE_KEY, DRAFT_STORAGE_KEY, Editor, type StoredDraft } from "@/components/editor/editor";
import { durationOptions } from "@/components/editor/durations";
import { cn } from "@/lib/cn";

/*
  Create: name, length and references (artists, tracks, albums, the user's own playlists, genres,
  moods or a description), with optional advanced controls. The "direction" panel shows what the
  engine will understand from the words given, before anything is generated, so a vague request
  can be sharpened up front. Generation returns a draft that opens straight in the editor.

  Generating goes through POST /api/generate, which reports each stage as it really starts; the
  form is kept in this tab (sessionStorage) so a reload, a lost connection or "Start over" never
  loses what was entered.
*/

interface StoredForm {
  name: string;
  durationMs: number;
  refs: Reference[];
  text: string;
  adv: AdvancedControls;
}

const CHATGPT_OPEN_KEY = "afterimage:create:chatgpt-open";
const CHATGPT_ANSWER_KEY = "afterimage:create:chatgpt-answer";

const MOODS = ["calm", "focus", "energetic", "party", "dark", "melancholic", "bright", "uplifting", "nocturnal", "driving", "dreamy", "aggressive", "romantic", "atmospheric", "groovy", "nostalgic"];
const MOOD_LABEL: Record<string, string> = { nocturnal: "late night" };

const KIND_LABEL: Record<Reference["kind"], string> = { track: "Track", artist: "Artist", album: "Album", playlist: "Playlist", genre: "Genre", mood: "Mood", text: "Description" };

interface Props {
  signedIn: boolean;
  /** The signed-in person's tag for work kept in this browser (src/server/crypto.ts → localWorkOwner). */
  owner?: string;
  provider: ProviderId;
  maxDurationMinutes: number;
  genreLabels: string[];
  generationsLeft: number | null;
  /** Curation engine v2: artists come from MusicBrainz, not from the catalogue (docs/CURATION_ENGINE.md). */
  engineV2?: boolean;
}

export function CreateFlow({ signedIn, owner, provider, maxDurationMinutes, genreLabels, generationsLeft, engineV2 = false }: Props) {
  // In demo mode the fictional catalogue doubles as the open data; otherwise v2 searches MusicBrainz.
  const openSearch = engineV2 && provider !== "demo";
  const [name, setName] = React.useState("");
  const [durationMs, setDurationMs] = React.useState(Math.min(60, maxDurationMinutes) * 60_000);
  const [refs, setRefs] = React.useState<Reference[]>([]);
  const [text, setText] = React.useState("");
  const [genreInput, setGenreInput] = React.useState("");
  const [showAdvanced, setShowAdvanced] = React.useState(false);
  const [adv, setAdv] = React.useState<AdvancedControls>({ energy: null, vocals: "any", maxPerArtist: 3, explicit: "allow", yearFrom: null, yearTo: null, excludedArtists: [], includeReferenceTracks: true });
  const [error, setError] = React.useState<string | null>(null);
  // The generation lives in a store outside this page (./generation-store), so leaving the page
  // doesn't lose it; this page shows its progress and opens its draft.
  const stage = React.useSyncExternalStore(subscribeGeneration, getGenerationStage, () => null);
  const finished = React.useSyncExternalStore(subscribeGeneration, getFinishedGeneration, getFinishedGeneration);
  // Generating only makes a draft (nothing is saved), so a timeout is reported as "try again", not "check first".
  // The store bounds each attempt (two minutes); this only stops the page waiting forever.
  const op = useOperation<PlaylistDraft>({ write: false, slowAfterMs: 20_000, timeoutMs: 6 * 60_000, queued: false });
  const busy = op.busy;
  const router = useRouter();
  const [formLoaded, setFormLoaded] = React.useState(false);
  const [draft, setDraft] = React.useState<StoredDraft | null>(null);
  const [draftKey, setDraftKey] = React.useState(0);
  const [restored, setRestored] = React.useState(false);

  // Bring back a draft kept in this tab (after a reload or the sign-in round trip).
  React.useEffect(() => {
    try {
      const raw = sessionStorage.getItem(DRAFT_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as StoredDraft;
        if (Array.isArray(parsed.items) && parsed.items.length && parsed.identity) {
          // sessionStorage exists only in the browser, so the draft is restored once after hydration.
          // eslint-disable-next-line react-hooks/set-state-in-effect
          setDraft(parsed);
          setRestored(true);
        }
      }
    } catch {
      // Unreadable: start fresh.
    }
    try {
      const raw = sessionStorage.getItem(CREATE_FORM_STORAGE_KEY);
      const f = raw ? (JSON.parse(raw) as Partial<StoredForm>) : null;
      if (f) {
        // As above: the form is restored once after hydration.
        if (typeof f.name === "string") setName(f.name.slice(0, 100));
        if (typeof f.durationMs === "number" && f.durationMs >= 60_000 && f.durationMs <= maxDurationMinutes * 60_000) setDurationMs(f.durationMs);
        if (Array.isArray(f.refs)) setRefs(f.refs.slice(0, 12));
        if (typeof f.text === "string") setText(f.text.slice(0, 300));
        if (f.adv && typeof f.adv === "object") setAdv((a) => ({ ...a, ...f.adv }));
      }
    } catch {
      // Unreadable: start with an empty form.
    }
    setFormLoaded(true);
  }, [maxDurationMinutes]);

  // Keep the form in this tab as it changes (after the saved copy has been read back).
  React.useEffect(() => {
    if (!formLoaded) return;
    try {
      sessionStorage.setItem(CREATE_FORM_STORAGE_KEY, JSON.stringify({ name, durationMs, refs, text, adv } satisfies StoredForm));
    } catch {
      // Storage full or blocked: the form still works, it just isn't kept.
    }
  }, [formLoaded, name, durationMs, refs, text, adv]);

  const pickedIds = new Set(refs.map((r) => `${r.kind}:${r.id ?? r.label}`));
  const addRef = (r: Reference) => {
    const key = `${r.kind}:${r.id ?? r.label}`;
    if (pickedIds.has(key)) return;
    if (refs.length >= 12) return setError("Up to 12 references. Remove one to add another.");
    setError(null);
    setRefs((xs) => [...xs, r]);
  };
  const removeRef = (k: number) => setRefs((xs) => xs.filter((_, i) => i !== k));
  const pickHit = (hit: SearchHit) => addRef({ kind: hit.kind, id: hit.id, label: hit.label, sublabel: hit.sublabel, imageUrl: hit.imageUrl, ...(openSearch ? { source: "musicbrainz" as const } : {}) });

  const addGenre = () => {
    const g = genreInput.trim();
    if (g.length < 2) return;
    addRef({ kind: "genre", label: g.slice(0, 60) });
    setGenreInput("");
  };
  const toggleMood = (m: string) => {
    const at = refs.findIndex((r) => r.kind === "mood" && r.label === m);
    if (at >= 0) removeRef(at);
    else addRef({ kind: "mood", label: m });
  };

  // What the engine will read from the words (genres, moods, era), shown before generating.
  const signals = React.useMemo(() => parseText([text, ...refs.filter((r) => r.kind === "genre" || r.kind === "mood").map((r) => r.label)].join(", ")), [text, refs]);
  const hasCatalogRef = refs.some((r) => r.kind === "artist" || r.kind === "track" || r.kind === "album" || r.kind === "playlist");
  const hasWords = signals.genres.length > 0 || signals.moods.length > 0;
  const unknownGenres = refs.filter((r) => r.kind === "genre" && parseText(r.label).genres.length === 0).map((r) => r.label);
  // A genre outside the known list still counts: it is used as a search term (the note below says so).
  const canGenerate = hasCatalogRef || hasWords || refs.some((r) => r.kind === "genre") || text.trim().length >= 3;

  // The request as the engine (and the ChatGPT handoff) receives it.
  const request = React.useMemo(() => {
    const references: Reference[] = [...refs];
    if (text.trim()) references.push({ kind: "text", label: text.trim().slice(0, 300) });
    return { name: name.trim() || suggestName(references), targetDurationMs: durationMs, references, advanced: adv };
  }, [refs, text, name, durationMs, adv]);

  const opened = React.useRef<PlaylistDraft | null>(null);
  const openDraft = (d: PlaylistDraft) => {
    // The page's operation and the store can both report the same finished generation.
    if (opened.current === d) return;
    opened.current = d;
    setDraft(toStoredDraft(d));
    setDraftKey((k) => k + 1);
    setRestored(false);
    requestAnimationFrame(() => document.getElementById("draft-top")?.scrollIntoView({ block: "start" }));
    // The day's remaining generations shown on this page are now one fewer.
    router.refresh();
  };

  // Starts a generation, or follows the one already running (this page was left and opened again).
  const follow = (input: unknown) =>
    op.run(
      (signal) => {
        // "Stop waiting" really stops it; leaving the page doesn't.
        signal.addEventListener("abort", cancelGeneration, { once: true });
        return runGeneration(input, { signedIn, owner });
      },
      { onSuccess: openDraft },
    );

  const seenFinished = React.useRef(finished.seq);
  React.useEffect(() => {
    if (generationRunning() && !draft) void follow(null);
    // One an earlier load started (the page was reloaded, or iOS killed the app) is collected with
    // its own key, and shown here as it is.
    else if (!draft)
      void resumeGeneration({ signedIn, owner }).then((resumed) => {
        if (resumed && generationRunning()) void follow(null);
      });
    // Once, on arrival: a later press of Generate starts its own.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // A generation that finished after this page stopped waiting for it still opens.
  React.useEffect(() => {
    if (finished.seq === seenFinished.current) return;
    seenFinished.current = finished.seq;
    if (finished.draft && !draft) openDraft(finished.draft);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finished]);

  const generate = async () => {
    if (chatOp.busy) return;
    setError(null);
    if (!canGenerate) return setError("Add at least one artist, track, genre, mood or a few words describing the playlist.");
    await follow(request);
  };

  // The manual ChatGPT handoff (docs/CHATGPT.md): the person copies the request, pastes the answer.
  const [showChatGpt, setShowChatGpt] = React.useState(false);
  React.useEffect(() => {
    try {
      // Reopened after Safari reloads the tab on the way back from the ChatGPT app.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (sessionStorage.getItem(CHATGPT_OPEN_KEY) === "1") setShowChatGpt(true);
    } catch {
      // ignore
    }
  }, []);
  const toggleChatGpt = () =>
    setShowChatGpt((v) => {
      try {
        if (v) sessionStorage.removeItem(CHATGPT_OPEN_KEY);
        else sessionStorage.setItem(CHATGPT_OPEN_KEY, "1");
      } catch {
        // ignore
      }
      return !v;
    });
  const chatOp = useOperation<PlaylistDraft>({ write: false, slowAfterMs: 15_000, timeoutMs: 95_000, queued: false });
  const brief = React.useMemo(() => buildBrief({ mode: "create", ...request, name: name.trim(), demo: provider === "demo" }), [request, name, provider]);
  const importAnswer = (answer: string) => {
    if (chatOp.busy || busy) return;
    void chatOp.run((signal) => getResult<PlaylistDraft>("/api/chatgpt/answer", { signal, timeoutMs: 90_000, body: { request, answer } }), {
      onSuccess: (d) => {
        try {
          sessionStorage.removeItem(CHATGPT_ANSWER_KEY);
        } catch {
          // ignore
        }
        openDraft(d);
      },
    });
  };

  const discard = () => {
    try {
      sessionStorage.removeItem(DRAFT_STORAGE_KEY);
    } catch {
      // ignore
    }
    setDraft(null);
    setRestored(false);
  };

  if (draft) {
    return (
      <div id="draft-top" className="flex flex-col gap-4 scroll-mt-24">
        {restored ? (
          <Notice tone="info">
            {signedIn ? "Your draft is back. Save it to keep it in your library." : "This is the draft you were working on in this tab."}
          </Notice>
        ) : null}
        {!signedIn ? (
          <Notice tone="info" title="You're creating as a guest">
            Export the track list, or sign in with Spotify to save the playlist to your account and keep it fresh with automatic refreshes.
          </Notice>
        ) : null}
        <Editor key={draftKey} mode="draft" name={draft.name} description={draft.description} targetDurationMs={draft.targetDurationMs} items={draft.items} identity={draft.identity} request={draft.request} notes={draft.notes} limitations={draft.limitations} provider={provider} maxDurationMinutes={maxDurationMinutes} signedIn={signedIn} onDiscard={discard} />
      </div>
    );
  }

  return (
    <form
      className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]"
      onSubmit={(e) => {
        e.preventDefault();
        void generate();
      }}
    >
      <div className="flex min-w-0 flex-col gap-5">
        <section className="panel grid gap-4 p-4 sm:grid-cols-[1fr_12rem] sm:p-5" aria-labelledby="basics">
          <h2 id="basics" className="sr-only">
            Basics
          </h2>
          <div>
            <Label htmlFor="name" hint="Optional">
              Name
            </Label>
            <Input id="name" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} placeholder="Named for you if left empty" autoComplete="off" />
          </div>
          <div>
            <Label htmlFor="duration">Length</Label>
            <Select id="duration" value={String(durationMs)} onChange={(e) => setDurationMs(Number(e.target.value))}>
              {durationOptions(maxDurationMinutes).map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
          </div>
        </section>

        <section className="panel flex flex-col gap-4 p-4 sm:p-5" aria-labelledby="refs">
          <div>
            <h2 id="refs" className="text-md font-semibold text-fg">
              References
            </h2>
            {engineV2 ? (
              <p className="mt-0.5 text-sm text-fg-subtle">Artists to build around, up to 12.{openSearch ? " Found in MusicBrainz, an open music database." : ""}</p>
            ) : (
              <p className="mt-0.5 text-sm text-fg-subtle">Artists, tracks or albums to build around{signedIn ? ", or one of your playlists" : ""}. Mix as many as you like, up to 12.</p>
            )}
          </div>
          {engineV2 ? (
            <CatalogSearch id="ref-search" types={["artist"]} source={openSearch ? "open" : "catalog"} delayMs={openSearch ? 600 : 320} label="Search for artists" placeholder="Search artists" onPick={pickHit} isPicked={(h) => pickedIds.has(`${h.kind}:${h.id}`)} />
          ) : (
            <CatalogSearch id="ref-search" types={signedIn ? ["artist", "track", "album", "playlist"] : ["artist", "track", "album"]} label="Search for artists, tracks or albums" placeholder="Search artists, tracks, albums" onPick={pickHit} isPicked={(h) => pickedIds.has(`${h.kind}:${h.id}`)} />
          )}

          {refs.length > 0 ? (
            <ul className="flex flex-wrap gap-2" aria-label="Chosen references">
              {refs.map((r, k) => (
                <li key={`${r.kind}:${r.id ?? r.label}`} className="flex h-9 max-w-full items-center gap-2 rounded-md border border-border-strong bg-surface-2 pl-1.5 pr-1 text-sm">
                  {r.source !== "musicbrainz" && (r.kind === "artist" || r.kind === "track" || r.kind === "album" || r.kind === "playlist") ? <Artwork src={r.imageUrl} alt="" size={24} className={r.kind === "artist" ? "rounded-full" : undefined} /> : <span className="pl-1 text-2xs uppercase tracking-label text-fg-subtle">{KIND_LABEL[r.kind]}</span>}
                  <span className="truncate text-fg">{MOOD_LABEL[r.label] ?? r.label}</span>
                  <button type="button" onClick={() => removeRef(k)} className="-my-px inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-sm text-fg-subtle hover:bg-surface-3 hover:text-fg active:bg-surface-3" aria-label={`Remove ${KIND_LABEL[r.kind].toLowerCase()} ${r.label}`}>
                    <X size={14} aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          ) : null}

          <div className="grid gap-4 border-t border-border pt-4 sm:grid-cols-2">
            <div>
              <Label htmlFor="genre">Genre</Label>
              <div className="flex gap-2">
                <Input
                  id="genre"
                  list="genre-list"
                  value={genreInput}
                  onChange={(e) => setGenreInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addGenre();
                    }
                  }}
                  placeholder="e.g. melodic bass"
                  autoComplete="off"
                  maxLength={60}
                />
                <Button type="button" onClick={addGenre} disabled={genreInput.trim().length < 2}>
                  Add
                </Button>
              </div>
              <datalist id="genre-list">
                {genreLabels.map((g) => (
                  <option key={g} value={g} />
                ))}
              </datalist>
            </div>
            <div>
              <Label htmlFor="describe" hint="Optional">
                Describe it
              </Label>
              <Textarea id="describe" value={text} onChange={(e) => setText(e.target.value.slice(0, 300))} rows={2} className="min-h-10" placeholder="dark melodic dubstep for night drives, 2010s" />
            </div>
          </div>

          <fieldset>
            <legend className="mb-2 text-sm font-medium text-fg-muted">Mood</legend>
            <div className="flex flex-wrap gap-1.5">
              {MOODS.map((m) => {
                const on = refs.some((r) => r.kind === "mood" && r.label === m);
                return (
                  <button key={m} type="button" aria-pressed={on} onClick={() => toggleMood(m)} className={cn("h-8 rounded-md border px-2.5 text-sm transition-colors", on ? "border-accent bg-accent/10 text-fg" : "border-border-strong text-fg-subtle hover:text-fg")}>
                    {MOOD_LABEL[m] ?? m}
                  </button>
                );
              })}
            </div>
          </fieldset>
        </section>

        <section className="panel p-0" aria-labelledby="advanced-toggle">
          <button id="advanced-toggle" type="button" aria-expanded={showAdvanced} aria-controls="advanced" onClick={() => setShowAdvanced((v) => !v)} className="flex w-full items-center justify-between px-4 py-3.5 text-left sm:px-5">
            <span>
              <span className="block text-md font-semibold text-fg">Advanced</span>
              <span className="block text-sm text-fg-subtle">Energy, vocals, artist variety, explicit content, era, exclusions</span>
            </span>
            <ChevronDown size={18} aria-hidden className={cn("shrink-0 text-fg-subtle transition-transform", showAdvanced && "rotate-180")} />
          </button>
          {showAdvanced ? <AdvancedPanel adv={adv} setAdv={setAdv} engineV2={engineV2} openSearch={openSearch} /> : null}
        </section>
      </div>

      <aside className="flex flex-col gap-4 lg:sticky lg:top-8 lg:self-start">
        <Direction signals={signals} refs={refs} hasCatalogRef={hasCatalogRef} unknownGenres={unknownGenres} />
        {error ? (
          <p role="alert" className="rounded-panel border border-bad/40 bg-surface-2 px-4 py-3 text-sm text-bad">
            {error}
          </p>
        ) : null}
        <Button type="submit" variant="primary" size="lg" busy={busy} disabled={!canGenerate && !busy} className="w-full justify-center" data-testid="generate">
          {busy ? "Building your playlist…" : "Generate playlist"}
        </Button>
        {busy ? <GenerationProgress stage={stage} /> : null}
        <OpStatus op={op} working={stage ? undefined : "Sending your request…"} slow="This is taking longer than usual. Still working on it…" allowCancel />
        <p className="text-xs text-fg-subtle">
          {generationsLeft !== null ? `${generationsLeft} generation${generationsLeft === 1 ? "" : "s"} left today. ` : ""}
          {provider === "demo" ? "Demo mode uses a fictional catalogue." : "Nothing is saved to Spotify until you choose to."}
          {signedIn ? null : " AFTERIMAGE is for people aged 16 and over."}
        </p>
        <section className="panel p-0" aria-labelledby="chatgpt-toggle">
          <button id="chatgpt-toggle" type="button" aria-expanded={showChatGpt} aria-controls="chatgpt-handoff" onClick={toggleChatGpt} className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left" data-testid="chatgpt-toggle">
            <span>
              <span className="block text-md font-semibold text-fg">Use ChatGPT instead</span>
              <span className="block text-sm text-fg-subtle">Ask ChatGPT in your own account, then paste its answer here</span>
            </span>
            <ChevronDown size={18} aria-hidden className={cn("shrink-0 text-fg-subtle transition-transform", showChatGpt && "rotate-180")} />
          </button>
          {showChatGpt ? (
            <div id="chatgpt-handoff" className="border-t border-border px-4 py-4">
              <HandoffSteps
                brief={brief}
                storageKey={CHATGPT_ANSWER_KEY}
                busy={chatOp.busy}
                disabledReason={canGenerate ? null : "Add a genre, a mood, an artist or a few words first."}
                submitLabel={chatOp.busy ? "Matching tracks…" : "Build playlist from answer"}
                onSubmit={importAnswer}
                status={<OpStatus op={chatOp} working="Finding ChatGPT's tracks on the music service…" slow="Still matching. Long playlists take up to a minute…" allowCancel />}
              />
            </div>
          ) : null}
        </section>
      </aside>
    </form>
  );
}

/**
 * Where generation is, from the stages the server reported. Stages the request doesn't use are
 * left out; nothing here is timed or estimated.
 */
function GenerationProgress({ stage }: { stage: GenerationStage | null }) {
  const at = stage ? STAGE_ORDER.indexOf(stage) : -1;
  const steps = STAGE_ORDER.filter((s) => s !== "finish" && (s !== "match" || stage === "match" || at > STAGE_ORDER.indexOf("match")));
  return (
    <div className="panel p-4" data-testid="generation-progress">
      <p role="status" aria-live="polite" className="text-sm font-medium text-fg">
        {stage ? STAGE_LABELS[stage] : "Starting…"}
      </p>
      <ol className="mt-2.5 flex flex-col gap-1.5 text-sm" aria-label="Steps">
        {steps.map((s) => {
          const i = STAGE_ORDER.indexOf(s);
          const state = i < at ? "done" : i === at ? "now" : "later";
          return (
            <li key={s} className={cn("flex items-center gap-2", state === "later" ? "text-fg-subtle" : "text-fg-muted")}>
              <span aria-hidden className={cn("h-1.5 w-1.5 shrink-0 rounded-full", state === "done" ? "bg-fg-muted" : state === "now" ? "bg-accent" : "bg-border-strong")} />
              <span>
                {STAGE_LABELS[s].replace("…", "")}
                <span className="sr-only">{state === "done" ? " (done)" : state === "now" ? " (in progress)" : ""}</span>
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function Direction({ signals, refs, hasCatalogRef, unknownGenres }: { signals: ReturnType<typeof parseText>; refs: Reference[]; hasCatalogRef: boolean; unknownGenres: string[] }) {
  const artists = refs.filter((r) => r.kind === "artist").length;
  const tracks = refs.filter((r) => r.kind === "track" || r.kind === "album" || r.kind === "playlist").length;
  const era = signals.years.from || signals.years.to ? `${signals.years.from ?? "…"}–${signals.years.to ?? "now"}` : null;
  const empty = !hasCatalogRef && signals.genres.length === 0 && signals.moods.length === 0;
  return (
    <section className="panel p-4" aria-labelledby="direction" aria-live="polite">
      <h2 id="direction" className="label-text">
        Direction
      </h2>
      {empty ? (
        <p className="mt-2 text-sm text-fg-subtle">Add references, a genre, a mood or a few words, and AFTERIMAGE will show what it understood here.</p>
      ) : (
        <dl className="mt-3 grid gap-2.5 text-sm">
          {signals.genres.length ? <Row label="Genres" value={signals.genres.slice(0, 6).join(", ")} /> : null}
          {signals.moods.length ? <Row label="Mood" value={signals.moods.map((m) => MOOD_LABEL[m] ?? m).join(", ")} /> : null}
          {signals.vocals.length ? <Row label="Vocals" value={signals.vocals.includes("instrumental") ? "mostly instrumental" : "vocal"} /> : null}
          {era ? <Row label="Era" value={era} /> : null}
          {artists || tracks ? <Row label="Built around" value={[artists ? `${artists} artist${artists === 1 ? "" : "s"}` : "", tracks ? `${tracks} track source${tracks === 1 ? "" : "s"}` : ""].filter(Boolean).join(", ")} /> : null}
        </dl>
      )}
      {hasCatalogRef && signals.genres.length === 0 ? <p className="mt-3 border-t border-border pt-3 text-xs text-fg-subtle">Spotify often doesn&apos;t say which genres an artist plays, so AFTERIMAGE works the style out from the music it finds. Adding a genre or mood makes the result more precise.</p> : null}
      {unknownGenres.length ? <p className="mt-3 border-t border-border pt-3 text-xs text-fg-subtle">Not in AFTERIMAGE&apos;s genre list: {unknownGenres.join(", ")}. It will still be used as a search term.</p> : null}
    </section>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid grid-cols-[5.5rem_1fr] gap-2">
      <dt className="text-fg-subtle">{label}</dt>
      <dd className="text-fg">{value}</dd>
    </div>
  );
}

function AdvancedPanel({ adv, setAdv, engineV2, openSearch }: { adv: AdvancedControls; setAdv: React.Dispatch<React.SetStateAction<AdvancedControls>>; engineV2: boolean; openSearch: boolean }) {
  const set = <K extends keyof AdvancedControls>(k: K, v: AdvancedControls[K]) => setAdv((a) => ({ ...a, [k]: v }));
  const energyValue = adv.energy == null ? "auto" : String(adv.energy);
  const year = (v: string) => {
    const n = Number(v);
    return v && Number.isInteger(n) && n >= 1900 && n <= 2100 ? n : null;
  };
  return (
    <div id="advanced" className="grid gap-5 border-t border-border px-4 py-4 sm:px-5">
      <div className="grid gap-2">
        <span className="text-sm font-medium text-fg-muted" id="energy-label">
          Energy
        </span>
        <div className="relative overflow-x-auto">
          <Segmented
            label="Energy"
            value={energyValue}
            onChange={(v) => set("energy", v === "auto" ? null : Number(v))}
            options={[
              { value: "auto", label: "Auto" },
              { value: "1", label: "Calm" },
              { value: "2", label: "Low" },
              { value: "3", label: "Medium" },
              { value: "4", label: "High" },
              { value: "5", label: "Intense" },
            ]}
          />
        </div>
        <p className="text-xs text-fg-subtle">Estimated from genre and track details; Spotify no longer provides audio analysis to new apps.</p>
      </div>
      <div className="grid gap-5 sm:grid-cols-2">
        <div className="grid gap-2">
          <span className="text-sm font-medium text-fg-muted">Vocals</span>
          <Segmented
            label="Vocals"
            value={adv.vocals ?? "any"}
            onChange={(v) => set("vocals", v)}
            options={[
              { value: "any", label: "Any" },
              { value: "vocal", label: "Vocal" },
              { value: "instrumental", label: "Instrumental" },
            ]}
          />
        </div>
        <div className="grid gap-2">
          <span className="text-sm font-medium text-fg-muted">Explicit content</span>
          <Segmented
            label="Explicit content"
            value={adv.explicit ?? "allow"}
            onChange={(v) => set("explicit", v)}
            options={[
              { value: "allow", label: "Allow" },
              { value: "avoid", label: "Avoid" },
            ]}
          />
        </div>
      </div>
      <Range id="max-artist" label="Most tracks per artist" min={1} max={8} value={adv.maxPerArtist ?? 3} onChange={(v) => set("maxPerArtist", v)} display={String(adv.maxPerArtist ?? 3)} />
      <div className="grid grid-cols-2 gap-4 sm:max-w-sm">
        <div>
          <Label htmlFor="year-from">From year</Label>
          <Input id="year-from" inputMode="numeric" placeholder="Any" maxLength={4} defaultValue={adv.yearFrom ?? ""} onChange={(e) => set("yearFrom", year(e.target.value))} />
        </div>
        <div>
          <Label htmlFor="year-to">To year</Label>
          <Input id="year-to" inputMode="numeric" placeholder="Any" maxLength={4} defaultValue={adv.yearTo ?? ""} onChange={(e) => set("yearTo", year(e.target.value))} />
        </div>
      </div>
      <div>
        <p className="mb-2 text-sm font-medium text-fg-muted">Leave out artists</p>
        <CatalogSearch
          id="exclude-search"
          types={["artist"]}
          label="Search for an artist to leave out"
          placeholder="Search artists"
          actionLabel="Leave out"
          source={openSearch ? "open" : "catalog"}
          delayMs={openSearch ? 600 : 320}
          isPicked={(h) => (adv.excludedArtists ?? []).some((a) => a.id === h.id)}
          onPick={(h) => {
            if (h.kind !== "artist") return;
            setAdv((a) => ({ ...a, excludedArtists: [...(a.excludedArtists ?? []), { id: h.id, name: h.label }].slice(0, 50) }));
          }}
        />
        {(adv.excludedArtists ?? []).length ? (
          <ul className="mt-2 flex flex-wrap gap-2">
            {(adv.excludedArtists ?? []).map((a: ArtistRef) => (
              <li key={a.id} className="flex h-8 items-center gap-1 rounded-md border border-border-strong pl-2.5 pr-1 text-sm text-fg-muted">
                {a.name}
                <button type="button" aria-label={`Stop leaving out ${a.name}`} onClick={() => setAdv((x) => ({ ...x, excludedArtists: (x.excludedArtists ?? []).filter((y) => y.id !== a.id) }))} className="-my-px inline-flex h-8 w-8 items-center justify-center rounded-sm text-fg-subtle hover:text-fg active:bg-surface-3">
                  <X size={13} aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {engineV2 ? null : <Switch id="include-refs" label="Include the reference tracks" description="Tracks you chose as references appear in the playlist." checked={adv.includeReferenceTracks !== false} onChange={(v) => set("includeReferenceTracks", v)} />}
    </div>
  );
}

function suggestName(refs: Reference[]): string {
  const words = refs.find((r) => r.kind === "text")?.label;
  if (words && words.length <= 40) return capitalise(words);
  const genre = refs.find((r) => r.kind === "genre")?.label;
  const mood = refs.find((r) => r.kind === "mood")?.label;
  const artist = refs.find((r) => r.kind === "artist")?.label;
  if (genre && mood) return capitalise(`${MOOD_LABEL[mood] ?? mood} ${genre}`);
  if (genre) return capitalise(genre);
  if (artist) return `${artist} and beyond`;
  const track = refs.find((r) => r.kind === "track")?.label;
  if (track) return `Inspired by ${track}`.slice(0, 100);
  if (mood) return capitalise(`${MOOD_LABEL[mood] ?? mood} mix`);
  return "New playlist";
}

function capitalise(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
