"use client";

import type * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ListMusic, Plus, Download, Settings, ShieldCheck, Home } from "lucide-react";
import { cn } from "@/lib/cn";
import { isPlainClick, setPending } from "@/components/playlist/opening";

export interface NavItem {
  href: string;
  label: string;
  icon: "home" | "create" | "playlists" | "import" | "settings" | "admin";
  /** A small count beside the label (owner notices); hidden when 0. */
  badge?: number;
  badgeLabel?: string;
}

function Count({ item, className }: { item: NavItem; className?: string }) {
  if (!item.badge) return null;
  return (
    <span className={cn("tabular inline-flex min-w-4 items-center justify-center rounded-full bg-accent-fill px-1 text-2xs font-semibold leading-4 text-accent-ink", className)}>
      <span aria-hidden>{item.badge > 99 ? "99+" : item.badge}</span>
      <span className="sr-only">{item.badgeLabel ?? `${item.badge} new`}</span>
    </span>
  );
}

const ICONS = { home: Home, create: Plus, playlists: ListMusic, import: Download, settings: Settings, admin: ShieldCheck };

function isActive(pathname: string, href: string) {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** The target page's loading screen shows at once (OpeningBoundary), unless it's this page. */
function pressed(e: React.MouseEvent, href: string, pathname: string) {
  if (pathname !== href && isPlainClick(e)) setPending({ href });
}

export function SidebarLinks({ items }: { items: NavItem[] }) {
  const pathname = usePathname();
  return (
    <ul className="flex flex-col gap-0.5">
      {items.map((item) => {
        const Icon = ICONS[item.icon];
        const active = isActive(pathname, item.href);
        return (
          <li key={item.href}>
            <Link href={item.href} aria-current={active ? "page" : undefined} onClick={(e) => pressed(e, item.href, pathname)} className={cn("flex h-9 items-center gap-3 rounded-md px-3 text-sm transition-colors", active ? "bg-surface-2 text-fg" : "text-fg-muted hover:bg-surface hover:text-fg")}>
              <Icon size={16} strokeWidth={1.75} className={active ? "text-accent" : "text-fg-subtle"} aria-hidden />
              {item.label}
              <Count item={item} className="ml-auto" />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export function TabBarLinks({ items }: { items: NavItem[] }) {
  const pathname = usePathname();
  return (
    <ul className="grid h-full" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
      {items.map((item) => {
        const Icon = ICONS[item.icon];
        const active = isActive(pathname, item.href);
        return (
          <li key={item.href}>
            <Link href={item.href} aria-current={active ? "page" : undefined} onClick={(e) => pressed(e, item.href, pathname)} className={cn("flex h-full flex-col items-center justify-center gap-1 text-2xs", active ? "text-fg" : "text-fg-subtle")}>
              <span className="relative">
                <Icon size={20} strokeWidth={1.75} className={active ? "text-accent" : undefined} aria-hidden />
                <Count item={item} className="absolute -right-2.5 -top-1.5" />
              </span>
              {item.label}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
