"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { deleteUserAction } from "@/server/actions/admin";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/field";
import { OpStatus } from "@/components/ui/op-status";
import { useOperation } from "@/components/ui/use-operation";

const REASONS = [
  { value: "under_16", label: "Belongs to someone under 16" },
  { value: "request", label: "The person asked" },
  { value: "abuse", label: "Abuse or misuse" },
  { value: "other", label: "Other" },
] as const;

/** Deletes a member's account (owner only, audited). The owner types the short id to confirm. */
export function DeleteUserForm({ userId }: { userId: string }) {
  const router = useRouter();
  const [reason, setReason] = useState<(typeof REASONS)[number]["value"]>("under_16");
  const [confirm, setConfirm] = useState("");
  const op = useOperation<null>({ slowAfterMs: 5000 });
  const shortId = userId.slice(0, 8);

  // A failure (also a lost connection) shows below and keeps the reason and confirmation as typed.
  const del = () => {
    if (confirm.trim().toLowerCase() !== shortId) return;
    void op.run(() => deleteUserAction({ userId, confirm, reason }), {
      onSuccess: () => {
        router.push("/admin/users");
        router.refresh();
      },
    });
  };

  function submit(e: React.FormEvent) {
    e.preventDefault();
    del();
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <p className="text-sm text-fg-muted">Deletes the account, its playlists, history, automations and connection at once. Playlists already on Spotify stay in the person&apos;s Spotify library. This can&apos;t be undone.</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="grid gap-2">
          <Label htmlFor="delete-reason">Reason</Label>
          <Select id="delete-reason" value={reason} onChange={(e) => setReason(e.target.value as typeof reason)}>
            {REASONS.map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </Select>
        </div>
        <div className="grid gap-2">
          <Label htmlFor="delete-confirm">
            Type <span className="font-mono text-fg">{shortId}</span> to confirm
          </Label>
          <Input id="delete-confirm" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={20} />
        </div>
      </div>
      <OpStatus op={op} working="Deleting the account…" onRetry={del} />
      <div>
        <Button type="submit" variant="danger" busy={op.busy} disabled={confirm.trim().toLowerCase() !== shortId}>
          Delete account
        </Button>
      </div>
    </form>
  );
}
