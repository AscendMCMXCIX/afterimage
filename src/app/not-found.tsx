import Link from "next/link";
import { Standalone } from "@/components/shell/standalone";
import { buttonClass } from "@/components/ui/button";

export default function NotFound() {
  return (
    <Standalone>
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
    </Standalone>
  );
}
