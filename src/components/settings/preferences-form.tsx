"use client";

import * as React from "react";
import { updatePreferencesAction } from "@/server/actions/account";
import { Button } from "@/components/ui/button";
import { Label, Range, Segmented, Select } from "@/components/ui/field";
import { durationOptions } from "@/components/editor/durations";
import { OpStatus } from "@/components/ui/op-status";
import { useOperation } from "@/components/ui/use-operation";

interface Prefs {
  explicit: "allow" | "avoid";
  defaultDurationMin: number;
  defaultRotationPercent: number;
}

export function PreferencesForm({ initial, maxDurationMinutes }: { initial: Prefs; maxDurationMinutes: number }) {
  const [p, setPrefs] = React.useState(initial);
  const op = useOperation<null>({ slowAfterMs: 5000 });
  // An edit after "Saved." makes that message untrue: clear it.
  const setP = (next: Prefs) => {
    if (op.phase === "done") op.reset();
    setPrefs(next);
  };
  // Always sends the values shown now (also when trying again after a failure).
  const save = () => void op.run(() => updatePreferencesAction(p));
  return (
    <div className="mt-3 flex flex-col gap-4">
      <div>
        <Label htmlFor="pref-length">Default length for new playlists</Label>
        <Select id="pref-length" value={String(p.defaultDurationMin * 60_000)} onChange={(e) => setP({ ...p, defaultDurationMin: Number(e.target.value) / 60_000 })}>
          {durationOptions(maxDurationMinutes, p.defaultDurationMin * 60_000).map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
      </div>
      {/* justify-items-start: a grid item stretches, and the segmented control should keep its own width. */}
      <div className="grid justify-items-start gap-2">
        <span className="text-sm font-medium text-fg-muted">Explicit tracks</span>
        <Segmented
          label="Explicit tracks"
          value={p.explicit}
          onChange={(v) => setP({ ...p, explicit: v })}
          options={[
            { value: "allow", label: "Allow" },
            { value: "avoid", label: "Avoid" },
          ]}
        />
      </div>
      <Range id="pref-rotation" label="Default share swapped per refresh" min={5} max={60} step={5} value={p.defaultRotationPercent} onChange={(v) => setP({ ...p, defaultRotationPercent: v })} display={`${p.defaultRotationPercent}%`} />
      <div className="flex flex-col items-start gap-2">
        <Button size="sm" onClick={save} busy={op.busy}>
          Save preferences
        </Button>
        <OpStatus op={op} working="Saving…" done="Saved." onRetry={save} className="self-stretch" />
      </div>
    </div>
  );
}
