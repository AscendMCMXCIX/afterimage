import Link from "next/link";
import { BrandMark, Wordmark } from "@/components/brand";

/** A single centred column for sign-in and the private-preview gate. */
export function Standalone({ children, footer }: { children: React.ReactNode; footer?: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col px-5" style={{ paddingTop: "max(1.5rem, env(safe-area-inset-top))", paddingBottom: "max(1.5rem, env(safe-area-inset-bottom))" }}>
      <header className="mx-auto flex w-full max-w-md items-center">
        <Link href="/" className="flex items-center gap-2.5" aria-label="AFTERIMAGE home">
          <BrandMark />
          <Wordmark subtitle />
        </Link>
      </header>
      <main id="main" className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center py-10">
        {children}
      </main>
      <footer className="mx-auto flex w-full max-w-md flex-wrap gap-x-4 gap-y-1 text-xs text-fg-subtle">
        {footer}
        <Link href="/legal/terms" className="hover:text-fg">
          Terms
        </Link>
        <Link href="/legal/privacy" className="hover:text-fg">
          Privacy
        </Link>
        <span>Not affiliated with Spotify.</span>
      </footer>
    </div>
  );
}
