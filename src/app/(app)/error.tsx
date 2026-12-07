"use client";

import { ErrorView } from "@/components/ui/error-view";

/** A signed-in page that failed to load. The shell and navigation stay, so nothing else is lost. */
export default function AppError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return <ErrorView error={error} retry={retry} />;
}
