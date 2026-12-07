"use client";

import { ErrorView } from "@/components/ui/error-view";

/** A playlist that couldn't be opened: says so, offers to try again, and a way back to the list. */
export default function PlaylistError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <ErrorView error={error} retry={retry} title="This playlist couldn't open" homeHref="/playlists" homeLabel="Back to playlists">
      Its tracks didn&apos;t load, probably because of a temporary problem. Nothing in it has changed. Try again, or go back to your playlists.
    </ErrorView>
  );
}
