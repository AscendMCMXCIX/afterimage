import type { Metadata } from "next";
import Link from "next/link";
import { BrandMark, Wordmark } from "@/components/brand";
import { LegalNav } from "./_components/legal-nav";
import { LAST_UPDATED } from "./_components/legal-meta";

export const metadata: Metadata = {
  title: { default: "Legal", template: "%s · Legal · AFTERIMAGE" },
};

/*
  Legal drafts (docs/legal/README.md). Static server-rendered prose, open without the private
  preview pass (src/lib/preview-policy.ts), so anyone can read them before signing in.
*/
export default function LegalLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh bg-bg">
      <a href="#legal-main" className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-10 focus:rounded-md focus:bg-surface-3 focus:px-3 focus:py-2 focus:text-sm">
        Skip to content
      </a>
      <header className="border-b border-border bg-chrome">
        <div className="mx-auto flex h-14 max-w-2xl items-center justify-between gap-4 px-5">
          <Link href="/" className="inline-flex items-center gap-2.5 rounded-md" aria-label="AFTERIMAGE home">
            <BrandMark size={20} />
            <Wordmark />
          </Link>
          <span className="label-text">Legal</span>
        </div>
      </header>

      <div className="mx-auto max-w-2xl px-5 pb-16 pt-6">
        <LegalNav />

        <div role="note" aria-label="Draft notice" className="mt-6 rounded-lg border border-warn/35 bg-surface p-4">
          <p className="text-sm font-semibold text-warn">Draft — not legal advice</p>
          <p className="mt-1 text-sm leading-6 text-fg-muted">
            These documents are working drafts. They have not been reviewed by a lawyer, they are not legal advice, and they may change before AFTERIMAGE opens to the public. Text in{" "}
            <span className="font-mono text-xs text-warn">[brackets]</span> is still to be configured.
          </p>
          <p className="mt-2 text-xs text-fg-subtle">Last updated {LAST_UPDATED}</p>
        </div>

        <main id="legal-main" className="mt-10">
          {children}
        </main>

        <footer className="mt-16 border-t border-border pt-6 text-xs leading-5 text-fg-subtle">
          <p>AFTERIMAGE is an independent service. It is not affiliated with, sponsored by or endorsed by Spotify AB. Spotify is a trademark of Spotify AB.</p>
          <p className="mt-2">
            <Link href="/legal" className="hover:text-fg">
              All legal documents
            </Link>
            {" · "}
            <Link href="/" className="hover:text-fg">
              Back to AFTERIMAGE
            </Link>
          </p>
        </footer>
      </div>
    </div>
  );
}
