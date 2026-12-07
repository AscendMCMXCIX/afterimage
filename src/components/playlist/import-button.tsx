"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { importPlaylistAction } from "@/server/actions/playlists";
import { Button } from "@/components/ui/button";

export function ImportButton({ providerPlaylistId, name, disabled }: { providerPlaylistId: string; name: string; disabled?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const go = async () => {
    setBusy(true);
    setError(null);
    const res = await importPlaylistAction({ providerPlaylistId });
    if (!res.ok) {
      setBusy(false);
      return setError(res.error);
    }
    router.push(`/playlists/${res.data.id}?tab=refresh`);
  };
  return (
    <div className="flex shrink-0 flex-col items-end gap-1">
      <Button size="sm" onClick={go} busy={busy} disabled={disabled} aria-label={`Import ${name}`}>
        {disabled ? "Empty" : "Import"}
      </Button>
      {error ? (
        <p role="alert" className="max-w-48 text-right text-xs text-bad">
          {error}
        </p>
      ) : null}
    </div>
  );
}
