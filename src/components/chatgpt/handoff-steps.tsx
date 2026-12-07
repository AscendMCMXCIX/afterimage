"use client";

import * as React from "react";
import { ClipboardPaste, Copy, ExternalLink, Share } from "lucide-react";
import type { Brief } from "@/lib/creative/brief";
import { Button, buttonClass } from "@/components/ui/button";
import { Label, Textarea } from "@/components/ui/field";
import { Notice } from "@/components/ui/misc";

/*
  The manual ChatGPT handoff, step by step (docs/CHATGPT.md), shared by Create and a playlist's
  Modify tab. Built for an iPhone first: Share opens the share sheet (with the ChatGPT app in it),
  Copy and Paste are one tap each, and the pasted answer is kept in this tab (sessionStorage) so
  switching to the ChatGPT app and back, even if Safari reloads the page, loses nothing.

  AFTERIMAGE sends nothing to ChatGPT: the person copies or shares the request, and pastes the
  answer back. The preview shows exactly what the request contains and what was left out.
*/

const CHATGPT_URL = "https://chatgpt.com/";

export function HandoffSteps({ brief, storageKey, busy, disabledReason, submitLabel, onSubmit, status }: { brief: Brief; storageKey: string; busy: boolean; disabledReason?: string | null; submitLabel: string; onSubmit: (answer: string) => void; status?: React.ReactNode }) {
  const [answer, setAnswer] = React.useState("");
  const [copied, setCopied] = React.useState<"copied" | "failed" | null>(null);
  const [canShare, setCanShare] = React.useState(false);
  const [pasteFailed, setPasteFailed] = React.useState(false);
  const [loaded, setLoaded] = React.useState(false);
  const manualCopy = React.useRef<HTMLTextAreaElement>(null);

  React.useEffect(() => {
    // Browser-only facts, read once after hydration.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCanShare(typeof navigator !== "undefined" && typeof navigator.share === "function");
    try {
      const kept = sessionStorage.getItem(storageKey);
      if (kept) setAnswer(kept.slice(0, 60_000));
    } catch {
      // Storage blocked: the answer simply isn't kept.
    }
    setLoaded(true);
  }, [storageKey]);

  React.useEffect(() => {
    if (!loaded) return;
    try {
      if (answer) sessionStorage.setItem(storageKey, answer);
      else sessionStorage.removeItem(storageKey);
    } catch {
      // ignore
    }
  }, [answer, loaded, storageKey]);

  // A changed request makes an earlier "Copied" stale.
  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCopied(null);
  }, [brief.text]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(brief.text);
      setCopied("copied");
    } catch {
      setCopied("failed");
      requestAnimationFrame(() => manualCopy.current?.select());
    }
  };

  const share = async () => {
    try {
      await navigator.share({ text: brief.text });
    } catch (err) {
      // Closing the share sheet is not a failure; anything else falls back to copying.
      if (!(err instanceof DOMException && err.name === "AbortError")) void copy();
    }
  };

  const paste = async () => {
    setPasteFailed(false);
    try {
      const text = await navigator.clipboard.readText();
      if (text.trim()) setAnswer(text.slice(0, 60_000));
      else setPasteFailed(true);
    } catch {
      setPasteFailed(true);
    }
  };

  const blocked = !!disabledReason;
  const answerId = `${storageKey.replace(/[^A-Za-z0-9-]/g, "-")}-answer`;

  return (
    <div className="flex flex-col gap-4">
      <ol className="flex flex-col gap-4">
        <li className="flex flex-col gap-2">
          <p className="text-sm font-medium text-fg">1. Send this request to ChatGPT</p>
          {blocked ? <p className="text-sm text-fg-subtle">{disabledReason}</p> : null}
          <div className="flex flex-wrap gap-2">
            {canShare ? (
              <Button type="button" variant="primary" onClick={() => void share()} disabled={blocked} data-testid="chatgpt-share">
                <Share className="h-4 w-4" aria-hidden />
                Share
              </Button>
            ) : null}
            <Button type="button" variant={canShare ? "secondary" : "primary"} onClick={() => void copy()} disabled={blocked} data-testid="chatgpt-copy">
              <Copy className="h-4 w-4" aria-hidden />
              {copied === "copied" ? "Copied" : "Copy request"}
            </Button>
            <a href={CHATGPT_URL} target="_blank" rel="noopener noreferrer" className={buttonClass("secondary", "md")} data-testid="chatgpt-open">
              <ExternalLink className="h-4 w-4" aria-hidden />
              Open ChatGPT
            </a>
          </div>
          <p aria-live="polite" className="text-xs text-fg-subtle">
            {copied === "copied" ? "Copied. Paste it into a ChatGPT chat." : copied === "failed" ? "Copying isn't allowed here. Select the request below and copy it." : null}
          </p>
          {copied === "failed" ? <Textarea ref={manualCopy} readOnly value={brief.text} rows={6} aria-label="Request for ChatGPT" className="text-xs" /> : null}
          <details className="group rounded-md border border-border px-3 py-2">
            <summary className="cursor-pointer text-sm text-fg-muted">What ChatGPT will see</summary>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-fg-subtle" data-testid="chatgpt-included">
              {brief.included.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
            <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md bg-surface-2 p-2 text-xs text-fg-muted" data-testid="chatgpt-brief">
              {brief.text}
            </pre>
          </details>
          {brief.withheld.length ? (
            <Notice tone="info" title="Left out of the request">
              <span className="block">Things picked from Spotify never go to ChatGPT or any AI. Your settings still apply when the answer is matched.</span>
              <ul className="mt-1 list-disc pl-5" data-testid="chatgpt-withheld">
                {brief.withheld.map((w) => (
                  <li key={w.label}>{w.label}</li>
                ))}
              </ul>
            </Notice>
          ) : null}
        </li>
        <li className="flex flex-col gap-2">
          <Label htmlFor={answerId} hint="Kept in this tab">
            2. Paste ChatGPT&rsquo;s answer
          </Label>
          <Textarea id={answerId} value={answer} onChange={(e) => setAnswer(e.target.value.slice(0, 60_000))} rows={5} placeholder="Paste the whole answer, including the code block" autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} data-testid="chatgpt-answer" />
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="secondary" onClick={() => void paste()} data-testid="chatgpt-paste">
              <ClipboardPaste className="h-4 w-4" aria-hidden />
              Paste
            </Button>
            {answer ? (
              <Button type="button" variant="ghost" onClick={() => setAnswer("")}>
                Clear
              </Button>
            ) : null}
          </div>
          {pasteFailed ? <p className="text-xs text-fg-subtle">Nothing to paste from here. Touch and hold the box above, then choose Paste.</p> : null}
        </li>
        <li className="flex flex-col gap-2">
          <p className="text-sm font-medium text-fg">3. Match the tracks</p>
          <Button type="button" variant="primary" size="lg" className="w-full justify-center sm:w-auto" busy={busy} disabled={blocked || answer.trim().length < 5} onClick={() => onSubmit(answer)} data-testid="chatgpt-build">
            {submitLabel}
          </Button>
          {status}
        </li>
      </ol>
      <p className="text-xs text-fg-subtle">Uses your own ChatGPT account and plan; AFTERIMAGE never sends anything to ChatGPT. Connecting ChatGPT directly, without copying, is waiting for OpenAI&rsquo;s approval.</p>
    </div>
  );
}
