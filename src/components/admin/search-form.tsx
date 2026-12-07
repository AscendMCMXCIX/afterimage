import { Search } from "lucide-react";
import { inputClass } from "@/components/ui/field";
import { buttonClass } from "@/components/ui/button";
import { cn } from "@/lib/cn";

/** A plain GET search form (works without JavaScript; the query lives in the URL). */
export function SearchForm({ action, q, label, placeholder }: { action: string; q: string; label: string; placeholder: string }) {
  return (
    <form action={action} method="get" role="search" className="flex w-full gap-2 sm:max-w-md">
      <label htmlFor="admin-search" className="sr-only">
        {label}
      </label>
      <div className="relative min-w-0 flex-1">
        <Search size={16} aria-hidden className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-fg-subtle" />
        <input id="admin-search" name="q" type="search" defaultValue={q} maxLength={100} placeholder={placeholder} autoComplete="off" className={cn(inputClass, "pl-9")} />
      </div>
      <button type="submit" className={buttonClass("secondary", "md")}>
        Search
      </button>
    </form>
  );
}
