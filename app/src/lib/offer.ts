/**
 * The hinge — pure domain logic (DB-free, unit-tested).
 *
 * Encodes the Offer / Truck / Order state machines from DATA-MODEL.md §2 and the
 * cascade selection rule. The repo (`offer-repo.ts`) performs these transitions
 * as conditional `UPDATE ... WHERE state=$expected` statements; this module is the
 * single source of truth for *which* transitions are legal and *who* is next.
 *
 * Guardrails honored here: no money (1.6/1.8); no manual readiness toggle (#5/3.3) —
 * the only truck release is pending→available, never on_job→available. M9 (1.5): an
 * order may need N trucks, all from ONE carrier — the cascade picks a carrier (not a
 * single truck), and accept assigns one driver per held truck.
 */
import type { OfferState, TruckState, OrderState } from '@lintas/types';

/**
 * Dispatcher response window before an offer times out and cascades.
 * 30 minutes (owner decision 2026-06-01). Server-side only — the countdown is a
 * pg-boss job (Slice B), never a browser timer. Real tuning / business-hours pause
 * is a later decision.
 */
export const COUNTDOWN_SECONDS = 1800;

/* ---------- Offer transitions ---------- */
export type OfferAction = 'accept' | 'decline' | 'timeout' | 'supersede';
const OFFER_TRANSITIONS: Record<OfferState, Partial<Record<OfferAction, OfferState>>> = {
  pending: { accept: 'accepted', decline: 'declined', timeout: 'timed_out', supersede: 'superseded' },
  accepted: {},
  declined: {},
  timed_out: {},
  superseded: {},
};
export function offerNext(from: OfferState, action: OfferAction): OfferState | null {
  return OFFER_TRANSITIONS[from]?.[action] ?? null;
}
/** Terminal offer states (no further transition). */
export function isOfferTerminal(s: OfferState): boolean {
  return s !== 'pending';
}

/* ---------- Truck transitions (event-driven readiness, #5) ---------- */
export type TruckAction = 'soft_lock' | 'assign' | 'release' | 'deliver' | 'go_available' | 'go_offline';
const TRUCK_TRANSITIONS: Record<TruckState, Partial<Record<TruckAction, TruckState>>> = {
  // `go_offline` = the carrier rests a truck ("Tandai istirahat"); `soft_lock` = an Offer references it.
  available: { soft_lock: 'pending', go_offline: 'offline' },
  pending: { assign: 'on_job', release: 'available' }, // accepted → on_job | declined/timeout → available
  on_job: { deliver: 'available' }, // event-driven readiness (#5): frees ONLY on delivery-confirmed (M5), never a manual toggle
  // `go_available` = the carrier's explicit "Siap jalan" tap — the SINGLE audited offline→available
  // writer (Phase READINESS, D4). Fixes the P0: nothing else moves a verified truck offline→available.
  offline: { go_available: 'available' },
};
export function truckNext(from: TruckState, action: TruckAction): TruckState | null {
  return TRUCK_TRANSITIONS[from]?.[action] ?? null;
}
/**
 * The only truck states a carrier may flip directly (readiness): `available ↔ offline`.
 * `pending` (soft-locked by an offer) and `on_job` (on a delivery) are machine-controlled
 * and READ-ONLY to the carrier (invariant #5 / 3.3 — no gameable readiness toggle).
 */
export function canCarrierToggleReadiness(state: TruckState): boolean {
  return state === 'available' || state === 'offline';
}

/* ---------- Order transitions (hinge subset) ---------- */
export type OrderHingeAction = 'start' | 'accept' | 'cancel';
export function orderNext(from: OrderState, action: OrderHingeAction): OrderState | null {
  if (action === 'start' && from === 'sourcing') return 'awaiting_acceptance';
  if (action === 'accept' && from === 'awaiting_acceptance') return 'dispatched';
  if (action === 'cancel' && (from === 'awaiting_acceptance' || from === 'sourcing')) return 'cancelled';
  return null;
}

/* ---------- cascade: pick the next carrier ---------- */
export interface CarrierCandidate {
  carrierId: string;
  verified: boolean; // carrier + its trucks verified (sourcing already filters; belt-and-suspenders)
}
/**
 * Choose the next carrier to offer, skipping carriers already tried for this order
 * and any unverified candidate. Input order is the live sourcing rank (re-sourced at
 * each cascade step, owner decision 2026-06-01), already filtered to carriers with
 * ≥ N available trucks (M9, single-carrier). The N-truck lock itself is the repo's
 * job; this is the pure "who's next" rule. Returns null when the cascade is
 * exhausted → order cancelled.
 */
export function selectNextCarrier(
  triedCarrierIds: readonly string[],
  candidates: readonly CarrierCandidate[],
): CarrierCandidate | null {
  const tried = new Set(triedCarrierIds);
  for (const c of candidates) {
    if (tried.has(c.carrierId)) continue;
    if (!c.verified) continue;
    return c;
  }
  return null;
}

/* ---------- multi-truck assignment validation (M9, 1.5) ---------- */
export interface TruckAssignment {
  truckId: string;
  driverId: string;
}
/**
 * Validate that the dispatcher's accept assignments cover EXACTLY the trucks the
 * offer holds, one driver each, with no driver assigned to two trucks of the same
 * order. Pure (DB-free): the driver-belongs-to-carrier / verified / not-busy checks
 * happen in the repo txn. Returns an error code, or null if the assignment is well-formed.
 */
export function validateAssignments(
  assignments: readonly TruckAssignment[],
  heldTruckIds: readonly string[],
): 'assignment_mismatch' | 'duplicate_driver' | null {
  if (assignments.length !== heldTruckIds.length) return 'assignment_mismatch';
  const held = new Set(heldTruckIds);
  const seenTrucks = new Set<string>();
  const seenDrivers = new Set<string>();
  for (const a of assignments) {
    if (!a.truckId || !a.driverId) return 'assignment_mismatch';
    if (!held.has(a.truckId) || seenTrucks.has(a.truckId)) return 'assignment_mismatch';
    seenTrucks.add(a.truckId);
    if (seenDrivers.has(a.driverId)) return 'duplicate_driver';
    seenDrivers.add(a.driverId);
  }
  return null;
}

/* ---------- driver assignment validation ---------- */
export interface DriverLike {
  carrierId: string;
  verificationStatus: string;
}
export interface OfferLike {
  carrierId: string;
}
/** A driver may be assigned only if they belong to the offer's carrier and are verified. */
export function assertDriverAssignable(driver: DriverLike | null, offer: OfferLike): void {
  if (!driver) throw new Error('driver_not_found');
  if (driver.carrierId !== offer.carrierId) throw new Error('driver_wrong_carrier');
  if (driver.verificationStatus !== 'verified') throw new Error('driver_not_verified');
}

/** countdownExpiresAt for a fresh offer, given a start time. */
export function countdownExpiry(startedAt: Date): Date {
  return new Date(startedAt.getTime() + COUNTDOWN_SECONDS * 1000);
}
