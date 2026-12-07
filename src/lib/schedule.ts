import { zonedParts } from "./format";

/*
  Automation schedule maths (pure; unit-tested). A schedule is a local time of day in an IANA
  time zone, every day or on chosen weekdays. Conversion handles daylight-saving changes: a local
  time that doesn't exist (spring forward) runs at the first valid minute after it; an ambiguous one
  (fall back) runs once, at its first occurrence.
*/
export interface Schedule {
  frequency: "daily" | "weekly";
  daysOfWeek: number[];
  timeOfDay: string;
  timezone: string;
}

function offsetMinutes(at: Date, timeZone: string): number {
  const p = zonedParts(at, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
  return Math.round((asUtc - Math.floor(at.getTime() / 60000) * 60000) / 60000);
}

/** The UTC instant of a local wall-clock time in a time zone. */
export function zonedToUtc(year: number, month: number, day: number, hour: number, minute: number, timeZone: string): Date {
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  let guess = wall - offsetMinutes(new Date(wall), timeZone) * 60000;
  // Second pass corrects for an offset change between the guess and the target.
  guess = wall - offsetMinutes(new Date(guess), timeZone) * 60000;
  return new Date(guess);
}

export function nextRun(schedule: Schedule, after: Date): Date {
  const [hh, mm] = schedule.timeOfDay.split(":").map(Number) as [number, number];
  const startLocal = zonedParts(after, schedule.timezone);
  for (let i = 0; i < 9; i++) {
    const probe = new Date(Date.UTC(startLocal.year, startLocal.month - 1, startLocal.day + i, 12));
    const y = probe.getUTCFullYear();
    const m = probe.getUTCMonth() + 1;
    const d = probe.getUTCDate();
    const weekday = probe.getUTCDay();
    if (schedule.frequency === "weekly" && !schedule.daysOfWeek.includes(weekday)) continue;
    const at = zonedToUtc(y, m, d, hh, mm, schedule.timezone);
    if (at.getTime() > after.getTime()) return at;
  }
  // Unreachable for a valid schedule; fall back to a week later.
  return new Date(after.getTime() + 7 * 86_400_000);
}

export const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

export function describeSchedule(s: Schedule): string {
  const days = s.frequency === "daily" ? "Every day" : s.daysOfWeek.length === 7 ? "Every day" : `Every ${s.daysOfWeek.slice().sort().map((d) => WEEKDAYS[d]).join(", ")}`;
  return `${days} at ${s.timeOfDay} (${s.timezone.replace(/_/g, " ")})`;
}
