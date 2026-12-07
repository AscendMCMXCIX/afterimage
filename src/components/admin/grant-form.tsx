"use client";

import { useId, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { grantComplimentaryProAction } from "@/server/actions/admin";
import { Button } from "@/components/ui/button";
import { Input, Label, Segmented } from "@/components/ui/field";
import { Notice } from "@/components/ui/misc";

/** Grants complimentary Pro to one user: permanent, or until the end of a chosen day (owner's time zone). */
export function GrantForm({ userId, userName, minDate, hasActive, timeZone }: { userId: string; userName: string; minDate: string; hasActive: boolean; timeZone: string }) {
  const id = useId();
  const router = useRouter();
  const [mode, setMode] = useState<"permanent" | "until">("permanent");
  const [date, setDate] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    if (mode === "until" && !date) {
      setError("Choose the last day of the grant.");
      return;
    }
    start(async () => {
      const res = await grantComplimentaryProAction({ userId, until: mode === "permanent" ? "permanent" : date, note: note.trim() || undefined });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setSuccess(res.data.replaced > 0 ? `Updated: ${userName}'s complimentary Pro was replaced.` : `${userName} now has complimentary Pro.`);
      setNote("");
      router.refresh();
    });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" aria-label={`Grant complimentary Pro to ${userName}`}>
      {hasActive ? <p className="text-xs text-fg-subtle">A new grant replaces the current complimentary grant (use it to change the end date).</p> : null}
      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-medium text-fg-muted">Duration</span>
        <Segmented
          label="Duration"
          value={mode}
          onChange={setMode}
          options={[
            { value: "permanent", label: "Permanent" },
            { value: "until", label: "Until a date" },
          ]}
        />
      </div>
      {mode === "until" ? (
        <div>
          <Label htmlFor={`${id}-date`} hint={`Through the end of that day (${timeZone})`}>
            Last day
          </Label>
          <Input id={`${id}-date`} type="date" min={minDate} value={date} onChange={(e) => setDate(e.target.value)} required />
        </div>
      ) : null}
      <div>
        <Label htmlFor={`${id}-note`} hint="Optional, owner-only">
          Note
        </Label>
        <Input id={`${id}-note`} value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Beta tester" autoComplete="off" />
      </div>
      {error ? <Notice tone="bad">{error}</Notice> : null}
      {success ? <Notice tone="good">{success}</Notice> : null}
      <div>
        <Button type="submit" variant="primary" busy={pending}>
          Grant complimentary Pro
        </Button>
      </div>
    </form>
  );
}
