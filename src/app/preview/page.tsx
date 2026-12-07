import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { currentPreviewPass, passStillValid } from "@/server/auth/preview";
import { getCurrentUser } from "@/server/auth/session";
import { previewIsPrivate } from "@/server/env";
import { safeNext } from "@/lib/safe-next";
import { Standalone } from "@/components/shell/standalone";
import { InviteForm } from "./invite-form";

export const metadata: Metadata = { title: "Private preview" };

export default async function PreviewPage({ searchParams }: { searchParams: Promise<{ next?: string; error?: string }> }) {
  const sp = await searchParams;
  const next = safeNext(sp.next ?? null, "/");
  if (!previewIsPrivate() || (await getCurrentUser()) || (await passStillValid(await currentPreviewPass()))) redirect(next);
  return (
    <Standalone>
      <h1 className="text-xl font-semibold tracking-tight text-fg">Private preview</h1>
      <p className="mt-2 text-sm text-fg-subtle">AFTERIMAGE is in a private preview. Enter your invite code to continue. Access lasts 30 days on this device.</p>
      <InviteForm next={next} initialError={sp.error === "invite" ? "Your Spotify account isn't part of the preview yet. Enter an invite code first." : null} />
      <p className="mt-6 border-t border-border pt-4 text-sm text-fg-subtle">
        Already a member, or the owner?{" "}
        <Link href={`/signin?next=${encodeURIComponent(next)}`} className="font-medium text-accent underline-offset-2 hover:underline">
          Sign in with Spotify
        </Link>
      </p>
    </Standalone>
  );
}
