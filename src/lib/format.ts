/* Durations, counts and dates written the same way on the server and in every browser. */

export function formatDuration(ms: number): string {
  const totalMin = Math.round(ms / 60000);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h === 0) return `${m} min`;
  if (m === 0) return `${h} hr`;
  return `${h} hr ${m} min`;
}

export function formatTrackTime(ms: number): string {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "7 Dec 2026" in UTC unless a time zone is given. */
export function formatDate(d: Date | string, timeZone = "UTC"): string {
  const date = typeof d === "string" ? new Date(d) : d;
  const parts = zonedParts(date, timeZone);
  return `${parts.day} ${MONTHS[parts.month - 1]} ${parts.year}`;
}

/** "7 Dec 2026, 14:05" in the given time zone. */
export function formatDateTime(d: Date | string, timeZone = "UTC"): string {
  const date = typeof d === "string" ? new Date(d) : d;
  const p = zonedParts(date, timeZone);
  return `${p.day} ${MONTHS[p.month - 1]} ${p.year}, ${String(p.hour).padStart(2, "0")}:${String(p.minute).padStart(2, "0")}`;
}

export function zonedParts(date: Date, timeZone: string): { year: number; month: number; day: number; hour: number; minute: number; weekday: number } {
  const fmt = new Intl.DateTimeFormat("en-GB", { timeZone, year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", hourCycle: "h23", weekday: "short" });
  const map: Record<string, string> = {};
  for (const p of fmt.formatToParts(date)) map[p.type] = p.value;
  const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  return { year: Number(map.year), month: Number(map.month), day: Number(map.day), hour: Number(map.hour) % 24, minute: Number(map.minute), weekday: weekdays.indexOf(map.weekday ?? "Sun") };
}

export function relativeTime(d: Date | string, now = new Date()): string {
  const date = typeof d === "string" ? new Date(d) : d;
  const diff = Math.round((date.getTime() - now.getTime()) / 60000);
  const abs = Math.abs(diff);
  const unit = abs < 60 ? plural(abs, "minute") : abs < 1440 ? plural(Math.round(abs / 60), "hour") : plural(Math.round(abs / 1440), "day");
  if (abs < 1) return "just now";
  return diff < 0 ? `${unit} ago` : `in ${unit}`;
}
