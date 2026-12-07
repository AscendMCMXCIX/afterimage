import { formatDuration } from "@/lib/format";

/** Common playlist lengths, in minutes. */
export const DURATION_PRESETS = [30, 45, 60, 90, 120, 180, 240, 300, 360, 480, 600];

/** Options for a length picker, limited by the usage limits, always including the current value. */
export function durationOptions(maxMinutes: number, currentMs?: number): { value: number; label: string }[] {
  const minutes = DURATION_PRESETS.filter((m) => m <= maxMinutes);
  const out = minutes.map((m) => ({ value: m * 60_000, label: formatDuration(m * 60_000) }));
  if (currentMs && !out.some((o) => o.value === currentMs)) {
    out.push({ value: currentMs, label: formatDuration(currentMs) });
    out.sort((a, b) => a.value - b.value);
  }
  return out;
}
