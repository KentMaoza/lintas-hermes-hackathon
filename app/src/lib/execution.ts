/**
 * Execution + tracking (M5) — pure domain logic (DB-free, unit-tested).
 *
 * Encodes the post-dispatch lifecycle from DATA-MODEL.md §2:
 *   Shipment: assigned → loading → in_transit → delivered
 *   Order:    dispatched → in_transit → delivered   (settled is M6, not here)
 *   Truck:    on_job → available  ONLY on delivery (invariant #5; see offer.ts)
 *
 * The two field events that drive it: weighbridge-in (load confirmed, with tonnage
 * + photo) and POD (delivery confirmed, with photo). POD is the single event that
 * frees the truck — there is no manual win-toggle anywhere (resolves 3.3 / #5).
 * No money moves in M5 (settlement is M6); reputation events are M7.
 */
import type { ShipmentState, OrderState } from '@lintas/types';

/* ---------- Shipment state machine ---------- */
export type ShipmentAction = 'start_loading' | 'confirm_loaded' | 'deliver';
const SHIPMENT_TRANSITIONS: Record<ShipmentState, Partial<Record<ShipmentAction, ShipmentState>>> = {
  assigned: { start_loading: 'loading', confirm_loaded: 'in_transit' }, // loading is an optional intermediate
  loading: { confirm_loaded: 'in_transit' },
  in_transit: { deliver: 'delivered' },
  delivered: {}, // terminal
};
export function shipmentNext(from: ShipmentState, action: ShipmentAction): ShipmentState | null {
  return SHIPMENT_TRANSITIONS[from]?.[action] ?? null;
}
export function isShipmentTerminal(s: ShipmentState): boolean {
  return s === 'delivered';
}
/** Shipment states where weighbridge-in (load confirm) is still legal. */
export const PRE_TRANSIT_STATES: readonly ShipmentState[] = ['assigned', 'loading'] as const;

/* ---------- Order transitions M5 owns ---------- */
export function orderExecutionNext(from: OrderState, action: 'confirm_loaded' | 'deliver'): OrderState | null {
  if (action === 'confirm_loaded' && from === 'dispatched') return 'in_transit';
  if (action === 'deliver' && from === 'in_transit') return 'delivered';
  return null;
}

/* ---------- Exceptions (driver → dispatcher → ops) ---------- */
export const EXCEPTION_TYPES = ['stuck', 'breakdown', 'washout', 'other'] as const;
export type ExceptionType = (typeof EXCEPTION_TYPES)[number];
export function isValidException(t: string): t is ExceptionType {
  return (EXCEPTION_TYPES as readonly string[]).includes(t);
}

/** Tonnage sanity for a weighbridge reading (heavy/bulk trucks; reject nonsense). */
export function isPlausibleTonnage(t: number | null | undefined): boolean {
  return t == null || (Number.isFinite(t) && t > 0 && t <= 100);
}

/* ---------- shared UI labels (pure; imported by client components) ---------- */

/**
 * Bahasa message for an ExecError code. Shared by the driver view AND the
 * dispatcher board so neither leaks a raw code like "bad_state" to a low-literacy
 * user (review #6) and the two can't drift (review #9).
 */
export function execErrorMessage(code: string): string {
  const M: Record<string, string> = {
    forbidden: 'This link/access is not valid for this task.',
    bad_state: 'Task status has changed. Reload the page.',
    invalid_tonnage: 'Tonnage does not look right. Check again.',
    invalid_exception: 'Unknown issue type.',
    shipment_not_found: 'Task not found.',
  };
  return M[code] ?? 'Failed. Try again.';
}

const SHIPMENT_STATE_LABEL: Record<string, string> = {
  assigned: 'Assigned',
  loading: 'Loading cargo',
  in_transit: 'In transit',
  delivered: 'Delivered',
};
/** Single source for shipment-state labels (driver view + dispatch board). Review #9. */
export function shipmentStateLabel(state: string): string {
  return SHIPMENT_STATE_LABEL[state] ?? state;
}

/* ---------- Readiness (carrier-side "Siap jalan", Phase READINESS) ---------- */
// Pure labels + the down-window date math, shared by the dashboard fleet UI + the repo.
// No DB, no vendor — unit-tested in execution.test.ts.

const TRUCK_STATE_LABEL: Record<string, string> = {
  available: 'Ready',
  pending: 'Locked by order', // soft-locked by a pending offer (read-only to the carrier)
  on_job: 'On the road', // on a delivery (frees only on POD, #5)
  offline: 'Resting',
};
/** Single source for truck-state labels (dashboard fleet readiness card). */
export function truckStateLabel(state: string): string {
  return TRUCK_STATE_LABEL[state] ?? state;
}

/** Reason a carrier rests a truck. Fixed chips keep it tap-not-type (D3). */
export const READINESS_REASONS = ['servis', 'supir', 'lainnya'] as const;
export type ReadinessReason = (typeof READINESS_REASONS)[number];
const READINESS_REASON_LABEL: Record<string, string> = {
  servis: 'Service / repair',
  supir: 'Driver off',
  lainnya: 'Other',
};
export function readinessReasonLabel(reason: string | null | undefined): string | null {
  if (!reason) return null;
  return READINESS_REASON_LABEL[reason] ?? reason;
}

/**
 * Down-window choice ("Sampai kapan?") → the instant the truck auto-returns to `available`.
 *   'today' → start of tomorrow WITA (rest for the rest of today; back tomorrow).
 *   'besok' → tomorrow 06:00 WITA (the default; rest through tomorrow morning).
 *   'manual' → null: never auto-returns; only the explicit "Siap jalan" tap brings it back.
 * Kalimantan is WITA (UTC+8); the server clock is UTC, so we compute the WITA wall-clock
 * instant explicitly. Unit-tested at the boundary.
 */
export const DOWN_WINDOWS = ['today', 'besok', 'manual'] as const;
export type DownWindow = (typeof DOWN_WINDOWS)[number];
export const DEFAULT_DOWN_WINDOW: DownWindow = 'besok';
const WITA_OFFSET_MS = 8 * 60 * 60 * 1000;

/** WITA wall-clock (y,m,d,hh,mm) → the real UTC instant. Month/day overflow normalizes. */
function witaInstant(y: number, m: number, d: number, hh: number, mm: number): Date {
  return new Date(Date.UTC(y, m, d, hh, mm) - WITA_OFFSET_MS);
}
export function downWindowUntil(window: DownWindow, now: Date = new Date()): Date | null {
  if (window === 'manual') return null;
  const wita = new Date(now.getTime() + WITA_OFFSET_MS); // shift so UTC getters read WITA wall-clock
  const y = wita.getUTCFullYear();
  const m = wita.getUTCMonth();
  const d = wita.getUTCDate();
  if (window === 'today') return witaInstant(y, m, d + 1, 0, 0); // start of tomorrow WITA
  return witaInstant(y, m, d + 1, 6, 0); // 'besok' → tomorrow 06:00 WITA
}

/** Bahasa for a down-until instant, e.g. "sampai besok pagi". null = "sampai diaktifkan lagi". */
export function unavailableUntilLabel(until: Date | string | null | undefined): string {
  if (!until) return 'until you reactivate it';
  const t = typeof until === 'string' ? new Date(until) : until;
  if (Number.isNaN(t.getTime())) return 'until you reactivate it';
  const wita = new Date(t.getTime() + WITA_OFFSET_MS);
  const hh = String(wita.getUTCHours()).padStart(2, '0');
  const mm = String(wita.getUTCMinutes()).padStart(2, '0');
  return `until ${wita.getUTCDate()}/${wita.getUTCMonth() + 1} ${hh}:${mm} WITA`;
}

/** Bahasa message for a readiness error code (dashboard fleet card; never a raw code). */
export function readinessErrorMessage(code: string): string {
  const M: Record<string, string> = {
    truck_busy: 'Truck is being used for an order and cannot be changed now.',
    truck_not_verified: 'Truck has not been verified by admin.',
    truck_not_found: 'Truck not found.',
    carrier_not_verified: 'Carrier is not verified yet, so your truck cannot appear.',
    forbidden: 'Access is not valid.',
    not_offline: 'Truck is already active.',
    not_available: 'Truck is not ready.',
  };
  return M[code] ?? 'Failed. Try again.';
}
