import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/server/auth/session";
import { isDemoMode, spotifyConfigured } from "@/server/env";
import { safeNext } from "@/lib/safe-next";
import { Standalone } from "@/components/shell/standalone";
import { Notice } from "@/components/ui/misc";
import { buttonClass } from "@/components/ui/button";

export const metadata: Metadata = { title: "Sign in" };

const ERRORS: Record<string, { title: string; body: string }> = {
  denied: { title: "Sign-in was cancelled", body: "Spotify didn't share access, so you weren't signed in. You can try again whenever you like." },
  state: { title: "That sign-in link expired", body: "Sign-in has to finish within 10 minutes in the same browser. Please start again." },
  allowlist: { title: "This Spotify account can't sign in yet", body: "While AFTERIMAGE is in Spotify's development mode, only accounts the owner has added in the Spotify developer dashboard can sign in." },
  unconfigured: { title: "Spotify isn't set up on this server", body: "The Spotify connection hasn't been configured yet, so signing in isn't possible right now." },
  rate: { title: "Too many attempts", body: "Please wait a few minutes before trying again." },
  conflict: { title: "Couldn't sign you in", body: "This Spotify account couldn't be linked. If it keeps happening, contact the owner." },
  spotify: { title: "Spotify didn't respond as expected", body: "Something went wrong while talking to Spotify. Please try again in a moment." },
  demo: { title: "Demo sign-in failed", body: "The demo account couldn't be created." },
  closed: { title: "New accounts are closed for now", body: "AFTERIMAGE isn't taking new accounts at the moment. Existing members can still sign in." },
};

export default async function SignInPage({ searchParams }: { searchParams: Promise<{ next?: string; error?: string }> }) {
  const sp = await searchParams;
  const next = safeNext(sp.next ?? null, "/");
  if (await getCurrentUser()) redirect(next);
  const error = sp.error ? ERRORS[sp.error] ?? ERRORS.spotify : null;
  const demo = isDemoMode();
  const spotify = spotifyConfigured();
  return (
    <Standalone>
      <h1 className="text-xl font-semibold tracking-tight text-fg">Sign in</h1>
      <p className="mt-2 text-sm text-fg-subtle">AFTERIMAGE uses your Spotify account to save playlists, import the ones you have and keep them fresh. It asks only for access to your playlists.</p>
      {error ? (
        <div className="mt-5">
          <Notice tone="bad" title={error.title}>
            {error.body}
          </Notice>
        </div>
      ) : null}
      <div className="mt-6 flex flex-col gap-3">
        {spotify ? (
          <a href={`/api/auth/spotify?next=${encodeURIComponent(next)}`} className={buttonClass("primary", "lg", "w-full justify-center")} data-testid="signin-spotify">
            Continue with Spotify
          </a>
        ) : !demo ? (
          <p className="text-sm text-fg-subtle">Spotify sign-in isn&apos;t available on this server yet.</p>
        ) : null}
        {demo ? (
          <div className="panel mt-2 flex flex-col gap-3 p-4">
            <p className="text-sm text-fg-muted">
              <span className="font-medium text-warn">Demo mode.</span> A local demo with a fictional catalogue and library. Nothing here touches Spotify.
            </p>
            <form action="/api/auth/demo" method="post" className="flex flex-col gap-2 sm:flex-row">
              <input type="hidden" name="next" value={next} />
              <button name="role" value="listener" className={buttonClass("secondary", "md", "flex-1 justify-center")} data-testid="demo-listener">
                Demo listener
              </button>
              <button name="role" value="owner" className={buttonClass("secondary", "md", "flex-1 justify-center")} data-testid="demo-owner">
                Demo owner
              </button>
            </form>
          </div>
        ) : null}
        <Link href="/create" className={buttonClass("ghost", "md", "w-full justify-center")}>
          Continue without an account
        </Link>
      </div>
      <p className="mt-6 text-xs text-fg-subtle">
        By continuing you confirm you are 16 or older and agree to the <Link href="/legal/terms" className="underline">Terms</Link>, and you acknowledge the <Link href="/legal/privacy" className="underline">Privacy Policy</Link>. You can disconnect Spotify and delete your data at any time.
      </p>
    </Standalone>
  );
}
