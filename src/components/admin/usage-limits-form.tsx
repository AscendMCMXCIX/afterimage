"use client";

import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { updateUsageLimitsAction } from "@/server/actions/admin";
import { Button } from "@/components/ui/button";
import { Input, Label, Segmented, Select } from "@/components/ui/field";
import { Notice } from "@/components/ui/misc";
import { OpStatus } from "@/components/ui/op-status";
import { useOperation } from "@/components/ui/use-operation";

type Audience = "guest" | "member";
type Frequency = "none" | "weekly" | "daily";

export interface LimitsValue {
  generationsPerDay: number;
  replacementsPerDay: number;
  savedPlaylists: number;
  managedPlaylists: number;
  automationFrequency: Frequency;
  versionsKept: number;
  maxDurationMinutes: number;
  importsPerDay: number;
}

type NumericKey = Exclude<keyof LimitsValue, "automationFrequency">;
export type Ranges = Record<NumericKey, { min: number; max: number; label: string }>;

const AUDIENCES: { value: Audience; label: string }[] = [
  { value: "member", label: "Members" },
  { value: "guest", label: "Guests" },
];

const ORDER: NumericKey[] = ["generationsPerDay", "replacementsPerDay", "importsPerDay", "savedPlaylists", "managedPlaylists", "versionsKept", "maxDurationMinutes"];

type Draft = Record<Audience, Record<NumericKey, string> & { automationFrequency: Frequency }>;

function toDraft(limits: Record<Audience, LimitsValue>): Draft {
  const out = {} as Draft;
  for (const { value: a } of AUDIENCES) {
    const l = limits[a];
    out[a] = { ...(Object.fromEntries(ORDER.map((k) => [k, String(l[k])])) as Record<NumericKey, string>), automationFrequency: l.automationFrequency };
  }
  return out;
}

/** The owner's usage limits for guests and members (one set for every member: there are no tiers). */
export function UsageLimitsForm({ limits, defaults, ranges }: { limits: Record<Audience, LimitsValue>; defaults: Record<Audience, LimitsValue>; ranges: Ranges }) {
  const id = useId();
  const router = useRouter();
  const [audience, setAudience] = useState<Audience>("member");
  const [draft, setDraft] = useState<Draft>(() => toDraft(limits));
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const op = useOperation<null>({ slowAfterMs: 5000 });

  function update(p: Audience, patch: Partial<Draft[Audience]>) {
    setSaved(false);
    setDraft((d) => ({ ...d, [p]: { ...d[p], ...patch } }));
  }

  function parse(): Record<Audience, LimitsValue> | string {
    const out = {} as Record<Audience, LimitsValue>;
    for (const p of AUDIENCES) {
      const d = draft[p.value];
      const nums = {} as Record<NumericKey, number>;
      for (const k of ORDER) {
        const r = ranges[k];
        const raw = d[k].trim();
        const v = Number(raw);
        if (raw === "" || !Number.isInteger(v)) return `${p.label}: ${r.label} must be a whole number.`;
        if (v < r.min || v > r.max) return `${p.label}: ${r.label} must be between ${r.min} and ${r.max}.`;
        nums[k] = v;
      }
      out[p.value] = { ...nums, automationFrequency: d.automationFrequency };
    }
    return out;
  }

  // A failure (also a lost connection) shows below and keeps every field as typed, for both audiences.
  function save() {
    setError(null);
    const parsed = parse();
    if (typeof parsed === "string") {
      op.reset();
      setError(parsed);
      return;
    }
    void op.run(() => updateUsageLimitsAction(parsed), {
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

  const d = draft[audience];
  const def = defaults[audience];
  return (
    <form onSubmit={submit} className="flex flex-col gap-5">
      <Segmented label="Who" value={audience} onChange={setAudience} options={AUDIENCES} />
      <div className="grid gap-4 sm:grid-cols-2">
        {ORDER.map((k) => {
          const changed = d[k].trim() !== String(def[k]);
          return (
            <div key={k}>
              <Label htmlFor={`${id}-${audience}-${k}`} hint={<span className={changed ? "text-accent" : undefined}>{changed ? `Changed · default ${def[k]}` : `Default ${def[k]}`}</span>}>
                {ranges[k].label}
              </Label>
              <Input id={`${id}-${audience}-${k}`} type="number" inputMode="numeric" min={ranges[k].min} max={ranges[k].max} step={1} value={d[k]} onChange={(e) => update(audience, { [k]: e.target.value } as Partial<Draft[Audience]>)} className="tabular" />
            </div>
          );
        })}
        <div>
          <Label htmlFor={`${id}-${audience}-freq`} hint={`Default ${def.automationFrequency}`}>
            Fastest automation
          </Label>
          <Select id={`${id}-${audience}-freq`} value={d.automationFrequency} onChange={(e) => update(audience, { automationFrequency: e.target.value as Frequency })}>
            <option value="none">None</option>
            <option value="weekly">Weekly</option>
            <option value="daily">Daily</option>
          </Select>
        </div>
      </div>
      {error ? <Notice tone="bad">{error}</Notice> : null}
      <OpStatus op={op} working="Saving…" onRetry={save} />
      {saved && !op.busy ? <Notice tone="good">Usage limits saved. They apply to new actions at once.</Notice> : null}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="primary" busy={op.busy}>
          Save usage limits
        </Button>
        <span className="text-xs text-fg-subtle">Only values that differ from the defaults are stored.</span>
      </div>
    </form>
  );
}
