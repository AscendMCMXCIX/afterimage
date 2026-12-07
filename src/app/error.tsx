"use client";

import { ErrorView } from "@/components/ui/error-view";

/** Shown when a page outside the signed-in area fails. The message is generic: details stay in the server logs. */
export default function ErrorPage({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <div className="px-5">
      <ErrorView error={error} retry={retry} />
    </div>
  );
}
