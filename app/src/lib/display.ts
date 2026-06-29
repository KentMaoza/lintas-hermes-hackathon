/**
 * Display-only pure helpers (no imports — safe to use in any client component).
 * Kept dependency-free so a client bundle that needs them never pulls in the
 * server/domain graph. Unit-tested in display.test.ts.
 */

/**
 * Humane "time remaining" for the live tracking ETA. The raw `etaHours` is a float
 * (e.g. 0.7), and "±0.7 hours left" reads as a bug to a low-literacy user. Render in the
 * unit a person actually thinks in: minutes under an hour, whole hours up to a day,
 * whole days beyond. Returns null when there's no ETA to show.
 */
export function formatEtaHours(h: number | null | undefined): string | null {
  if (h == null || !Number.isFinite(h)) return null;
  if (h <= 0) return 'almost there';
  if (h < 1) {
    // round to the nearest 5 min — the ± prefix already signals "rough"
    const m = Math.round((h * 60) / 5) * 5;
    if (m <= 0) return 'almost there';
    if (m >= 60) return '±1 hour left';
    return `±${m} minutes left`;
  }
  if (h < 24) return `±${Math.round(h)} hours left`;
  return `±${Math.round(h / 24)} days left`;
}

/**
 * Collapse runs of consecutive items that share a display key into one. Used for the
 * tracking timeline, where several pings in the same minute with the same label/flags
 * render as identical rows (noise). Only CONSECUTIVE duplicates collapse — a later,
 * separate "Singgah" is kept. Data is untouched; this is presentation only.
 */
export function collapseConsecutive<T>(items: readonly T[], keyOf: (x: T) => string): T[] {
  const out: T[] = [];
  let prev: string | null = null;
  for (const it of items) {
    const k = keyOf(it);
    if (k !== prev) out.push(it);
    prev = k;
  }
  return out;
}
