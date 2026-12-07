import Link from "next/link";
import { buttonClass } from "@/components/ui/button";

/*
  Not found inside the app (a playlist that isn't yours, a malformed id). Renders within the app
  shell, which already provides the page's <main> landmark; the root not-found page (with its own
  standalone layout) is for URLs outside the app.
*/
export default function AppNotFound() {
  return (
    <div className="mx-auto max-w-md py-10">
      <p className="label-text">Not found</p>
      <h1 className="mt-2 text-xl font-semibold tracking-tight text-fg">This page doesn&apos;t exist</h1>
      <p className="mt-2 text-sm text-fg-subtle">It may have been removed, or the link is wrong. Playlists can only be opened by the account that owns them.</p>
      <div className="mt-6 flex gap-2">
        <Link href="/" className={buttonClass("primary")}>
          Go home
        </Link>
        <Link href="/playlists" className={buttonClass("ghost")}>
          Playlists
        </Link>
      </div>
    </div>
  );
}
