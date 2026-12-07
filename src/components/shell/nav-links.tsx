"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ListMusic, Plus, Download, Settings, ShieldCheck, Home } from "lucide-react";
import { cn } from "@/lib/cn";

export interface NavItem {
  href: string;
  label: string;
  icon: "home" | "create" | "playlists" | "import" | "settings" | "admin";
}

const ICONS = { home: Home, create: Plus, playlists: ListMusic, import: Download, settings: Settings, admin: ShieldCheck };

function isActive(pathname: string, href: string) {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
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
            <Link href={item.href} aria-current={active ? "page" : undefined} className={cn("flex h-9 items-center gap-3 rounded-md px-3 text-sm transition-colors", active ? "bg-surface-2 text-fg" : "text-fg-muted hover:bg-surface hover:text-fg")}>
              <Icon size={16} strokeWidth={1.75} className={active ? "text-accent" : "text-fg-subtle"} aria-hidden />
              {item.label}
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
            <Link href={item.href} aria-current={active ? "page" : undefined} className={cn("flex h-full flex-col items-center justify-center gap-1 text-2xs", active ? "text-fg" : "text-fg-subtle")}>
              <Icon size={20} strokeWidth={1.75} className={active ? "text-accent" : undefined} aria-hidden />
              {item.label}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
