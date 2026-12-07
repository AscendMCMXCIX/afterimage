"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/cn";

const SECTIONS = [
  { href: "/admin", label: "Overview" },
  { href: "/admin/users", label: "Users" },
  { href: "/admin/jobs", label: "Jobs" },
  { href: "/admin/errors", label: "Errors" },
  { href: "/admin/diagnostics", label: "Diagnostics" },
  { href: "/admin/security", label: "Security" },
  { href: "/admin/usage", label: "Usage & costs" },
  { href: "/admin/settings", label: "Settings" },
  { href: "/admin/invites", label: "Invites" },
];

function isActive(pathname: string, href: string) {
  if (href === "/admin") return pathname === "/admin";
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** Section switcher: one scrollable row on phones, wrapping on larger screens. */
export function AdminNav() {
  const pathname = usePathname();
  const listRef = useRef<HTMLUListElement>(null);

  // On phones the row scrolls sideways: bring the current section into view (horizontally only).
  useEffect(() => {
    const list = listRef.current;
    const current = list?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!list || !current || list.scrollWidth <= list.clientWidth) return;
    const left = current.offsetLeft - (list.clientWidth - current.offsetWidth) / 2;
    list.scrollLeft = Math.max(0, left);
  }, [pathname]);

  return (
    <nav aria-label="Admin sections" className="mb-6 border-b border-border">
      <ul ref={listRef} className="relative -mb-px flex gap-1 overflow-x-auto pb-px [scrollbar-width:none] sm:flex-wrap [&::-webkit-scrollbar]:hidden">
        {SECTIONS.map((s) => {
          const active = isActive(pathname, s.href);
          return (
            <li key={s.href} className="shrink-0">
              <Link
                href={s.href}
                aria-current={active ? "page" : undefined}
                className={cn("flex h-10 items-center border-b-2 px-3 text-sm whitespace-nowrap transition-colors", active ? "border-accent text-fg" : "border-transparent text-fg-subtle hover:text-fg")}
              >
                {s.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
