"use client";

import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy } from "lucide-react";
import { createInviteAction } from "@/server/actions/admin";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/field";
import { Notice } from "@/components/ui/misc";
import { OpStatus } from "@/components/ui/op-status";
import { useOperation } from "@/components/ui/use-operation";

/** Creates a preview invite and shows its code exactly once. */
export function InviteForm({ minDate, timeZone }: { minDate: string; timeZone: string }) {
  const id = useId();
  const router = useRouter();
  const [label, setLabel] = useState("");
  const [maxUses, setMaxUses] = useState("1");
  const [expires, setExpires] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ code: string; label: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const op = useOperation<{ id: string; code: string }>({ slowAfterMs: 5000 });

  // A failure (also a lost connection) shows below the fields and keeps what was typed.
  function create() {
    setError(null);
    const uses = Number(maxUses);
    if (!Number.isInteger(uses) || uses < 1 || uses > 1000) {
      op.reset();
      setError("Uses must be a whole number from 1 to 1,000.");
      return;
    }
    const sentLabel = label.trim();
    void op.run(() => createInviteAction({ label, maxUses: uses, expires: expires || null }), {
      onSuccess: (data) => {
        setCreated({ code: data.code, label: sentLabel });
        setCopied(false);
        setLabel("");
        setMaxUses("1");
        setExpires("");
        router.refresh();
      },
    });
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    create();
  }

  async function copy() {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(created.code);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="flex flex-col gap-5">
      {created ? (
        <div className="panel-inset flex flex-col gap-3 p-4" role="status">
          <div>
            <p className="label-text">Invite code for {created.label}</p>
            <p className="tabular mt-1.5 font-mono text-xl font-semibold tracking-wide break-all text-fg select-all">{created.code}</p>
          </div>
          <p className="text-xs text-warn">Copy it now: it is shown only once. Only a hash is stored, so it can&apos;t be shown again.</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" onClick={copy}>
              {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
              {copied ? "Copied" : "Copy code"}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setCreated(null)}>
              Done
            </Button>
          </div>
        </div>
      ) : null}
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1.3fr)]">
        <div>
          <Label htmlFor={`${id}-label`}>Label</Label>
          <Input id={`${id}-label`} value={label} onChange={(e) => setLabel(e.target.value)} maxLength={80} required placeholder="Who or what it's for" autoComplete="off" />
        </div>
        <div>
          <Label htmlFor={`${id}-uses`}>Max uses</Label>
          <Input id={`${id}-uses`} type="number" inputMode="numeric" min={1} max={1000} step={1} value={maxUses} onChange={(e) => setMaxUses(e.target.value)} required className="tabular" />
        </div>
        <div>
          <Label htmlFor={`${id}-expires`} hint="Optional">
            Expires after
          </Label>
          <Input id={`${id}-expires`} type="date" min={minDate} value={expires} onChange={(e) => setExpires(e.target.value)} aria-describedby={`${id}-tz`} />
          <p id={`${id}-tz`} className="mt-1 text-xs text-fg-subtle">
            End of that day, {timeZone}
          </p>
        </div>
        {error ? (
          <div className="sm:col-span-3">
            <Notice tone="bad">{error}</Notice>
          </div>
        ) : null}
        <OpStatus op={op} working="Creating the invite…" onRetry={create} className="sm:col-span-3" />
        <div className="sm:col-span-3">
          <Button type="submit" variant="primary" busy={op.busy}>
            Create invite
          </Button>
        </div>
      </form>
    </div>
  );
}
