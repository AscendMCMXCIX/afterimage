import { zonedParts } from "@/lib/format";
import { zonedToUtc } from "@/lib/schedule";

/*
  Date inputs on the owner dashboard ("YYYY-MM-DD" from <input type="date">) mean the END of that
  day in the owner's time zone: a grant "until 31 Dec" lasts through 31 Dec where the owner lives.
*/

function safeZone(timeZone: string): string {
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone });
    return timeZone;
  } catch {
    return "UTC";
  }
}

/** The last millisecond of a calendar day in a time zone, or null for an invalid date. */
export function endOfLocalDay(dateStr: string, timeZone: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const check = new Date(Date.UTC(y, mo - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null;
  const next = new Date(Date.UTC(y, mo - 1, d + 1));
  const startOfNext = zonedToUtc(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), 0, 0, safeZone(timeZone));
  return new Date(startOfNext.getTime() - 1);
}

/** Today's date in a time zone as "YYYY-MM-DD" (for a date input's min). */
export function localDateString(at: Date, timeZone: string): string {
  const p = zonedParts(at, safeZone(timeZone));
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}
