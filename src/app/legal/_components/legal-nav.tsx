"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/cn";
import { LEGAL_PAGES } from "./legal-meta";

export function LegalNav() {
  const pathname = usePathname();
  const items = [{ href: "/legal", label: "Overview" }, ...LEGAL_PAGES];
  return (
    <nav aria-label="Legal pages">
      <ul className="flex flex-wrap gap-x-1 gap-y-1 text-sm">
        {items.map((it) => {
          const current = pathname === it.href;
          return (
            <li key={it.href}>
              <Link
                href={it.href}
                aria-current={current ? "page" : undefined}
                className={cn("inline-flex h-8 items-center rounded-md px-2.5 transition-colors", current ? "bg-surface-3 text-fg" : "text-fg-subtle hover:bg-surface-2 hover:text-fg")}
              >
                {it.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
