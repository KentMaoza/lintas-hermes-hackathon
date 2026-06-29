/**
 * Execution tracking (M5, Slice B) — pure helpers (DB-free, unit-tested).
 *
 * Milestones are the tracking spine that "stops customer calls" (DECISIONS 2.6).
 * Dead-zone handling is first-class: a coordinate-less ping is EXPECTED silence on
 * a Kalimantan route, not an alarm. Ferry/barge legs are a milestone type
 * (`ferry_handoff`) per DATA-MODEL §6 — not a separate sub-flow in v1.
 */
import type { MilestoneType } from '@lintas/types';
import { haversineKm } from '@/lib/geo';

export { haversineKm }; // re-export so callers/tests import geo math from one place

export const MILESTONE_TYPES = ['gps_ping', 'town_anchor', 'crossing', 'ferry_handoff', 'exception', 'photo'] as const;
export function isValidMilestoneType(t: string): t is MilestoneType {
  return (MILESTONE_TYPES as readonly string[]).includes(t);
}

/**
 * Foreground auto-GPS cadence in minutes (P5 / D-GPS-1). The driver view auto-captures a position on
 * this interval while a shipment is `in_transit` AND the app is foreground+visible (the web platform
 * is foreground-only; true closed-app hourly GPS needs the deferred Capacitor build, P6). A launch
 * default (DECISIONS 1.10 family) — watch ping density + battery at the pilot and tune. The server
 * ingest (Milestones) + offline buffer already absorb this write volume; `StubGps` stays a no-op.
 */
export const TRACK_INTERVAL_MIN = 15;

/**
 * The "locating" milestone types — the subset that represents the truck reporting a
 * position/leg (vs `exception`/`photo`). Reputation's data-gap check counts these
 * (M7); keep new locating types in this list so they're counted as engagement.
 */
export const LOCATING_MILESTONE_TYPES = ['gps_ping', 'town_anchor', 'crossing', 'ferry_handoff'] as const;

/**
 * Whether a ping is a dead-zone marker: an explicit flag wins, else a coordinate-less
 * gps_ping IS one (expected silence, not an alarm). Single source for both the live
 * (`recordMilestone`) and offline-buffered (`recordBufferedPings`) ingest paths.
 */
export function deriveDeadZone(type: string, lat: number | null, explicit?: boolean): boolean {
  return explicit ?? (type === 'gps_ping' && lat == null);
}

export interface PingLike {
  lat: number | null;
  lng: number | null;
  isDeadZone: boolean;
}

/** Most recent milestone (input is sorted newest-first) that carries real coords. */
export function lastKnownLocation<T extends PingLike>(orderedDecc: readonly T[]): T | null {
  for (const m of orderedDecc) if (m.lat != null && m.lng != null) return m;
  return null;
}

/** True if the latest milestone is a dead-zone ping — silence is expected, not an alarm. */
export function deadZoneActive(orderedDecc: readonly { isDeadZone: boolean }[]): boolean {
  return Boolean(orderedDecc[0]?.isDeadZone);
}

/** Rough remaining road km (straight-line × 1.4, mirroring the maps stub heuristic). */
export function remainingRoadKm(from: { lat: number; lng: number }, dest: { lat: number; lng: number }): number {
  return Math.round(haversineKm(from, dest) * 1.4);
}

/** Rough ETA in hours from remaining km at an average speed. 0 once basically there. */
export function etaHours(remainingKm: number, avgKmh = 45): number {
  if (remainingKm <= 1) return 0;
  return Math.round((remainingKm / avgKmh) * 10) / 10;
}

const LABEL: Record<string, string> = {
  gps_ping: 'Latest location',
  town_anchor: 'Stop',
  crossing: 'Crossing',
  ferry_handoff: 'Ferry / boat crossing',
  exception: 'Issue',
  photo: 'Photo',
};
export function milestoneLabel(type: string): string {
  return LABEL[type] ?? type;
}
