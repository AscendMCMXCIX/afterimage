"use client";

import * as React from "react";
import { resumeGeneration } from "./generation-store";

/**
 * In every page of the app shell: on load, collects a generation an earlier load started and
 * didn't finish (a reload, or iOS killing the Home Screen app), so its playlist is ready without
 * a second generation (./generation-store). Renders nothing.
 */
export function ResumeGeneration({ signedIn }: { signedIn: boolean }) {
  React.useEffect(() => {
    void resumeGeneration({ signedIn });
  }, [signedIn]);
  return null;
}
