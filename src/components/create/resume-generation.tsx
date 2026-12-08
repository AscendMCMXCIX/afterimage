"use client";

import * as React from "react";
import { resumeGeneration } from "./generation-store";
import { sweepLocalWork } from "@/lib/local-work-sweep";

/**
 * In every page of the app shell, on load:
 * - tidies what this browser keeps in localStorage for another person, or for nobody once the
 *   session has ended (src/lib/local-work-sweep.ts);
 * - then collects a generation an earlier load started and didn't finish (a reload, or iOS
 *   killing the Home Screen app), so its playlist is ready without a second generation
 *   (./generation-store).
 *
 * `owner` is the signed-in person's tag (src/server/crypto.ts → localWorkOwner), or null. Renders nothing.
 */
export function ResumeGeneration({ owner }: { owner: string | null }) {
  React.useEffect(() => {
    sweepLocalWork(owner);
    void resumeGeneration({ signedIn: owner !== null, owner: owner ?? undefined });
  }, [owner]);
  return null;
}
