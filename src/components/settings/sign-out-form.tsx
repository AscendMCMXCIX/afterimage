"use client";

import { clearLocalWork } from "@/lib/local-work";
import { buttonClass } from "@/components/ui/button";

/** Signs out (a plain form post, so it works before scripts load) and clears this tab's unsaved work. */
export function SignOutForm() {
  return (
    <form action="/api/auth/signout" method="post" onSubmit={() => clearLocalWork()}>
      <button className={buttonClass("ghost", "sm")}>Sign out</button>
    </form>
  );
}
