"use client";

import { useId, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { updatePlanLimitsAction } from "@/server/actions/admin";
import { Button } from "@/components/ui/button";
import { Input, Label, Segmented, Select, Switch } from "@/components/ui/field";
import { Notice } from "@/components/ui/misc";

type PlanId = "guest" | "free" | "pro";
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
  advancedCuration: boolean;
}

type NumericKey = Exclude<keyof LimitsValue, "automationFrequency" | "advancedCuration">;
export type Ranges = Record<NumericKey, { min: number; max: number; label: string }>;

const PLANS: { value: PlanId; label: string }[] = [
  { value: "guest", label: "Guest" },
  { value: "free", label: "Free" },
  { value: "pro", label: "Pro" },
];

const ORDER: NumericKey[] = ["generationsPerDay", "replacementsPerDay", "importsPerDay", "savedPlaylists", "managedPlaylists", "versionsKept", "maxDurationMinutes"];

type Draft = Record<PlanId, Record<NumericKey, string> & { automationFrequency: Frequency; advancedCuration: boolean }>;

function toDraft(limits: Record<PlanId, LimitsValue>): Draft {
  const out = {} as Draft;
  for (const p of ["guest", "free", "pro"] as PlanId[]) {
    const l = limits[p];
    out[p] = { ...(Object.fromEntries(ORDER.map((k) => [k, String(l[k])])) as Record<NumericKey, string>), automationFrequency: l.automationFrequency, advancedCuration: l.advancedCuration };
  }
  return out;
}

export function PlanLimitsForm({ limits, defaults, ranges }: { limits: Record<PlanId, LimitsValue>; defaults: Record<PlanId, LimitsValue>; ranges: Ranges }) {
  const id = useId();
  const router = useRouter();
  const [plan, setPlan] = useState<PlanId>("free");
  const [draft, setDraft] = useState<Draft>(() => toDraft(limits));
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();

  function update(p: PlanId, patch: Partial<Draft[PlanId]>) {
    setSaved(false);
    setDraft((d) => ({ ...d, [p]: { ...d[p], ...patch } }));
  }

  function parse(): Record<PlanId, LimitsValue> | string {
    const out = {} as Record<PlanId, LimitsValue>;
    for (const p of PLANS) {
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
      out[p.value] = { ...nums, automationFrequency: d.automationFrequency, advancedCuration: d.advancedCuration };
    }
    return out;
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const parsed = parse();
    if (typeof parsed === "string") {
      setError(parsed);
      return;
    }
    start(async () => {
      const res = await updatePlanLimitsAction(parsed);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setSaved(true);
      router.refresh();
    });
  }

  const d = draft[plan];
  const def = defaults[plan];
  return (
    <form onSubmit={submit} className="flex flex-col gap-5">
      <Segmented label="Plan" value={plan} onChange={setPlan} options={PLANS} />
      <div className="grid gap-4 sm:grid-cols-2">
        {ORDER.map((k) => {
          const changed = d[k].trim() !== String(def[k]);
          return (
            <div key={k}>
              <Label htmlFor={`${id}-${plan}-${k}`} hint={<span className={changed ? "text-accent" : undefined}>Default {def[k]}</span>}>
                {ranges[k].label}
              </Label>
              <Input id={`${id}-${plan}-${k}`} type="number" inputMode="numeric" min={ranges[k].min} max={ranges[k].max} step={1} value={d[k]} onChange={(e) => update(plan, { [k]: e.target.value } as Partial<Draft[PlanId]>)} className="tabular" />
            </div>
          );
        })}
        <div>
          <Label htmlFor={`${id}-${plan}-freq`} hint={`Default ${def.automationFrequency}`}>
            Fastest automation
          </Label>
          <Select id={`${id}-${plan}-freq`} value={d.automationFrequency} onChange={(e) => update(plan, { automationFrequency: e.target.value as Frequency })}>
            <option value="none">None</option>
            <option value="weekly">Weekly</option>
            <option value="daily">Daily</option>
          </Select>
        </div>
      </div>
      <Switch id={`${id}-${plan}-adv`} checked={d.advancedCuration} onChange={(v) => update(plan, { advancedCuration: v })} label="Advanced curation" description="Genre, mood, energy and era controls when creating." />
      {error ? <Notice tone="bad">{error}</Notice> : null}
      {saved ? <Notice tone="good">Plan limits saved. They apply to new actions at once.</Notice> : null}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="primary" busy={pending}>
          Save limits for all plans
        </Button>
        <span className="text-xs text-fg-subtle">Only values that differ from the defaults are stored.</span>
      </div>
    </form>
  );
}
