"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { updateFeatureFlagsAction } from "@/server/actions/admin";
import { Button } from "@/components/ui/button";
import { Input, Label, Switch, Textarea } from "@/components/ui/field";
import { Notice } from "@/components/ui/misc";
import { OpStatus } from "@/components/ui/op-status";
import { useOperation } from "@/components/ui/use-operation";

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
  const op = useOperation<null>({ slowAfterMs: 5000 });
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

  // A failure (also a lost connection) shows below and keeps every change as it is.
  function save() {
    setError(null);
    if (!budgetValid) {
      op.reset();
      setError(`Set the AI budget between 0 and ${aiBudgetMax} US dollars.`);
      return;
    }
    void op.run(() => updateFeatureFlagsAction({ ...flags, aiDailyBudgetUsd: budgetNumber, maintenanceMessage: message.trim() || null }), {
      onSuccess: () => {
        setSaved(true);
        router.refresh();
      },
    });
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    save();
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
      <OpStatus op={op} working="Saving…" onRetry={save} />
      {saved && !dirty && !op.busy ? <Notice tone="good">Settings saved.</Notice> : null}
      <div>
        <Button type="submit" variant="primary" busy={op.busy} disabled={!dirty && !op.busy}>
          Save settings
        </Button>
      </div>
    </form>
  );
}
