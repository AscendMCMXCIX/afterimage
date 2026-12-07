"use client";

import * as React from "react";
import Link from "next/link";
import { pressLink } from "@/components/playlist/opening";

/**
 * next/link for links between signed-in pages: a press shows the target page's loading screen at
 * once (OpeningBoundary). Links to pages outside the app shell behave as plain links.
 */
export function AppLink({ href, onClick, ...rest }: Omit<React.ComponentProps<typeof Link>, "href"> & { href: string }) {
  return (
    <Link
      href={href}
      onClick={(e) => {
        onClick?.(e);
        pressLink(e, href);
      }}
      {...rest}
    />
  );
}
