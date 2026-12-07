"use client";

import Link from "next/link";
import { Button, buttonClass } from "@/components/ui/button";

/** Shown when a page fails. The message is generic: details stay in the server logs. */
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="mx-auto flex min-h-[60dvh] max-w-md flex-col justify-center px-5 py-10">
      <p className="label-text">Something went wrong</p>
      <h1 className="mt-2 text-xl font-semibold tracking-tight text-fg">This page couldn&apos;t load</h1>
      <p className="mt-2 text-sm text-fg-subtle">It may be a temporary problem. Try again, and if it keeps happening, come back a little later.</p>
      {error.digest ? <p className="mt-2 text-xs text-fg-subtle">Reference: {error.digest}</p> : null}
      <div className="mt-6 flex gap-2">
        <Button variant="primary" onClick={reset}>
          Try again
        </Button>
        <Link href="/" className={buttonClass("ghost")}>
          Go home
        </Link>
      </div>
    </div>
  );
}
