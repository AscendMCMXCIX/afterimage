"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { updateFeatureFlagsAction } from "@/server/actions/admin";
import { Button } from "@/components/ui/button";
import { Input, Label, Switch, Textarea } from "@/components/ui/field";
import { Notice } from "@/components/ui/misc";

export interface FlagsValue {
  guestMode: boolean;
  newAccounts: boolean;
  automation: boolean;
  inactiveDeletion: boolean;
  maintenanceMessage: string | null;
  curationV2: boolean;
  aiInterpreter: boolean;
  aiDailyBudgetUsd: number;
}

export function FlagsForm({ initial, aiKeyConfigured, aiBudgetMax }: { initial: FlagsValue; aiKeyConfigured: boolean; aiBudgetMax: number }) {
  const router = useRouter();
  const [flags, setFlags] = useState<FlagsValue>(initial);
  const [message, setMessage] = useState(initial.maintenanceMessage ?? "");
  const [budget, setBudget] = useState(String(initial.aiDailyBudgetUsd));
  const budgetNumber = Number(budget);
  const budgetValid = budget.trim() !== "" && Number.isFinite(budgetNumber) && budgetNumber >= 0 && budgetNumber <= aiBudgetMax;
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();
  const dirty =
    flags.guestMode !== initial.guestMode ||
    flags.newAccounts !== initial.newAccounts ||
    flags.automation !== initial.automation ||
    flags.inactiveDeletion !== initial.inactiveDeletion ||
    flags.curationV2 !== initial.curationV2 ||
    flags.aiInterpreter !== initial.aiInterpreter ||
    (budgetValid && budgetNumber !== initial.aiDailyBudgetUsd) ||
    message.trim() !== (initial.maintenanceMessage ?? "");

  function set<K extends keyof FlagsValue>(k: K, v: FlagsValue[K]) {
    setSaved(false);
    setFlags((f) => ({ ...f, [k]: v }));
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!budgetValid) {
      setError(`Set the AI budget between 0 and ${aiBudgetMax} US dollars.`);
      return;
    }
    start(async () => {
      const res = await updateFeatureFlagsAction({ ...flags, aiDailyBudgetUsd: budgetNumber, maintenanceMessage: message.trim() || null });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setSaved(true);
      router.refresh();
    });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-5">
      <Switch id="flag-guest" checked={flags.guestMode} onChange={(v) => set("guestMode", v)} label="Guest mode" description="Signed-out visitors can generate playlists within the guest allowance." />
      <Switch id="flag-accounts" checked={flags.newAccounts} onChange={(v) => set("newAccounts", v)} label="New accounts" description="New people can sign up. Existing members can always sign in." />
      <Switch id="flag-automation" checked={flags.automation} onChange={(v) => set("automation", v)} label="Scheduled refreshes" description="Global switch for automation. Off pauses every scheduled refresh; manual refreshes still work." />
      {!flags.automation ? <Notice tone="warn">Scheduled refreshes are paused for everyone while this is off.</Notice> : null}
      <Switch id="flag-inactive" checked={flags.inactiveDeletion} onChange={(v) => set("inactiveDeletion", v)} label="Delete inactive accounts" description="Accounts unused for 12 months are scheduled for deletion and removed 30 days later unless used again (the published retention policy). Owners and accounts with an automated playlist that is still refreshing are kept." />
      {!flags.inactiveDeletion ? <Notice tone="warn">The retention policy promises this deletion. Turn it off only briefly, for example while investigating a problem.</Notice> : null}
      <Switch
        id="flag-curation-v2"
        checked={flags.curationV2}
        onChange={(v) => set("curationV2", v)}
        label="Curation engine v2"
        description="Chooses music from open music databases (MusicBrainz, ListenBrainz) and uses Spotify only to find and save the tracks. Off: the original engine runs."
      />
      <Switch
        id="flag-ai"
        checked={flags.aiInterpreter}
        onChange={(v) => set("aiInterpreter", v)}
        label="AI request reading"
        description="With engine v2, an AI model helps read requests the built-in parser can't fully understand. It sees only the words typed into AFTERIMAGE, never Spotify data."
      />
      {flags.aiInterpreter && !aiKeyConfigured ? <Notice tone="warn">No ANTHROPIC_API_KEY is set, so AI reading stays off until one is added (docs/OWNER_ACTIONS.md).</Notice> : null}
      {flags.aiInterpreter && !flags.curationV2 ? <Notice tone="warn">AI reading only works with engine v2 on.</Notice> : null}
      <div>
        <Label htmlFor="flag-ai-budget" hint="US dollars a day">
          AI daily spending limit
        </Label>
        <Input id="flag-ai-budget" inputMode="decimal" value={budget} onChange={(e) => (setSaved(false), setBudget(e.target.value))} aria-invalid={!budgetValid} />
      </div>
      <div>
        <Label htmlFor="flag-maintenance" hint={`${message.length}/280`}>
          Maintenance message
        </Label>
        <Textarea id="flag-maintenance" value={message} maxLength={280} onChange={(e) => (setSaved(false), setMessage(e.target.value))} placeholder="Shown to everyone when set. Leave empty for none." rows={2} />
      </div>
      {error ? <Notice tone="bad">{error}</Notice> : null}
      {saved && !dirty ? <Notice tone="good">Settings saved.</Notice> : null}
      <div>
        <Button type="submit" variant="primary" busy={pending} disabled={!dirty}>
          Save settings
        </Button>
      </div>
    </form>
  );
}
