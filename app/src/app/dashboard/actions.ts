'use server';

import { revalidatePath } from 'next/cache';
import { requireSession, AuthError } from '@/lib/auth';
import { isUniqueViolation } from '@/lib/prisma-errors';
import {
  getMyCarrier, addTruck, updateTruck, removeTruck, addDriver, updateDriver, removeDriver,
  type TruckInput, type DriverInput,
} from '@/lib/carrier-repo';
import { acceptAndAssign, declineAndCascade } from '@/lib/offer-repo';
import type { TruckAssignment } from '@/lib/offer';
import { resendJobToDriver, regenerateDriverJoinCode, revokeDriverJoinCode } from '@/lib/dispatch-repo';
import { onShipmentsAssigned } from '@/lib/lifecycle-events';
import { carrierConfirmLoaded, carrierConfirmPod } from '@/lib/execution-repo';
import { setTruckAvailable, setTruckUnavailable, extendUnavailable, fleetLibur } from '@/lib/readiness-repo';
import { DOWN_WINDOWS, READINESS_REASONS, type DownWindow, type ReadinessReason } from '@/lib/execution';
import { saveRateCard, type RateItemInput } from '@/lib/rate-card-repo';
import { parseRateText, type ParsedRateRow } from '@/lib/quote';
import { logger } from '@/lib/log';
import { captureError } from '@/lib/observability';

/**
 * Dispatcher inbox actions. Auth: resolve the session account → its Carrier, and
 * pass that carrier id as the actor — the repo asserts the offer belongs to it, so
 * a dispatcher can never act on another carrier's offer. We never trust a
 * carrierId from the client.
 */

export type DispatchResult<T = void> = { ok: true; data: T } | { ok: false; error: string };

function fail(e: unknown): { ok: false; error: string } {
  if (e instanceof AuthError) return { ok: false, error: e.code };
  // Unexpected exceptions: log server-side, return a generic code (no leak).
  // Known HingeError codes still flow through via the actions' `r.error`.
  captureError(e, 'dashboard');
  logger('dashboard').error({ err: e }, 'dashboard action failed');
  return { ok: false, error: 'unknown_error' };
}

async function myCarrierId(): Promise<string> {
  const s = await requireSession();
  const carrier = await getMyCarrier(s.accountId);
  if (!carrier) throw new AuthError('forbidden');
  return carrier.id;
}

/** carrierId + accountId (the audit actor) for the readiness actions. */
async function myCarrierContext(): Promise<{ carrierId: string; accountId: string }> {
  const s = await requireSession();
  const carrier = await getMyCarrier(s.accountId);
  if (!carrier) throw new AuthError('forbidden');
  return { carrierId: carrier.id, accountId: s.accountId };
}

// Coerce client-supplied readiness params to a known value (never trust the client).
const safeWindow = (w: string): DownWindow => (DOWN_WINDOWS as readonly string[]).includes(w) ? (w as DownWindow) : 'besok';
const safeReason = (r: string | null): ReadinessReason | null =>
  r != null && (READINESS_REASONS as readonly string[]).includes(r) ? (r as ReadinessReason) : null;

export async function accept(offerId: string, assignments: TruckAssignment[]): Promise<DispatchResult<{ shipmentIds: string[] }>> {
  try {
    const carrierId = await myCarrierId();
    const r = await acceptAndAssign(offerId, assignments, carrierId);
    if (!r.ok) return { ok: false, error: r.error };
    // Shipments-assigned domain event → relay each job to its driver's WhatsApp
    // (M9: one offer can hold N trucks → N shipments). Resilient by design — a failed
    // relay never undoes a committed acceptance; Wave 2 moves it off the hot path.
    await onShipmentsAssigned(r.shipmentIds);
    revalidatePath('/dashboard');
    return { ok: true, data: { shipmentIds: r.shipmentIds } };
  } catch (e) {
    return fail(e);
  }
}

export async function decline(offerId: string): Promise<DispatchResult<{ outcome: string }>> {
  try {
    const carrierId = await myCarrierId();
    const r = await declineAndCascade(offerId, carrierId);
    if (!r.ok) return { ok: false, error: r.error };
    revalidatePath('/dashboard');
    return { ok: true, data: { outcome: r.outcome } };
  } catch (e) {
    return fail(e);
  }
}

/* ----------------------------- M4: dispatch + driver -------------------------- */

/** Re-send the job to the driver's WhatsApp (the relay), auth-scoped to my carrier. */
export async function resendDriverLink(shipmentId: string): Promise<DispatchResult<{ sent: boolean }>> {
  try {
    const carrierId = await myCarrierId();
    const r = await resendJobToDriver(carrierId, shipmentId);
    return { ok: true, data: { sent: r.sent } };
  } catch (e) {
    return fail(e);
  }
}

/** Regenerate a driver's join code (old link stops working). Auth-scoped to my carrier. */
export async function regenerateJoinCode(driverId: string): Promise<DispatchResult<{ code: string }>> {
  try {
    const carrierId = await myCarrierId();
    const code = await regenerateDriverJoinCode(carrierId, driverId);
    revalidatePath('/dashboard');
    return { ok: true, data: { code } };
  } catch (e) {
    return fail(e);
  }
}

/** Revoke a driver's join code entirely. Auth-scoped to my carrier. */
export async function revokeJoinCode(driverId: string): Promise<DispatchResult> {
  try {
    const carrierId = await myCarrierId();
    await revokeDriverJoinCode(carrierId, driverId);
    revalidatePath('/dashboard');
    return { ok: true, data: undefined };
  } catch (e) {
    return fail(e);
  }
}

/* --------------------- M5: dispatcher fallback confirm (for call-in drivers) --- */

/** Dispatcher marks a job loaded (weighbridge-in fallback). Auth-scoped to my carrier. */
export async function markLoaded(shipmentId: string): Promise<DispatchResult> {
  try {
    const carrierId = await myCarrierId();
    const r = await carrierConfirmLoaded(carrierId, shipmentId, {});
    if (!r.ok) return { ok: false, error: r.error };
    revalidatePath('/dashboard');
    return { ok: true, data: undefined };
  } catch (e) {
    return fail(e);
  }
}

/** Dispatcher marks a job delivered (POD fallback) — frees the truck (invariant #5). */
export async function markDelivered(shipmentId: string): Promise<DispatchResult> {
  try {
    const carrierId = await myCarrierId();
    const r = await carrierConfirmPod(carrierId, shipmentId, {});
    if (!r.ok) return { ok: false, error: r.error };
    revalidatePath('/dashboard');
    return { ok: true, data: undefined };
  } catch (e) {
    return fail(e);
  }
}

/* ----------------------- Phase READINESS: carrier "Siap jalan" ---------------- */

/** "Siap jalan": mark a truck available (offline→available) — the single audited writer (D4). */
export async function markAvailable(truckId: string): Promise<DispatchResult> {
  try {
    const { carrierId, accountId } = await myCarrierContext();
    const r = await setTruckAvailable(carrierId, truckId, accountId);
    if (!r.ok) return { ok: false, error: r.error };
    revalidatePath('/dashboard');
    return { ok: true, data: undefined };
  } catch (e) {
    return fail(e);
  }
}

/** "Tandai istirahat": rest a truck (available→offline) with a reason + down-window. */
export async function markUnavailable(truckId: string, window: string, reason: string | null): Promise<DispatchResult> {
  try {
    const { carrierId, accountId } = await myCarrierContext();
    const r = await setTruckUnavailable(carrierId, truckId, safeWindow(window), safeReason(reason), accountId);
    if (!r.ok) return { ok: false, error: r.error };
    revalidatePath('/dashboard');
    return { ok: true, data: undefined };
  } catch (e) {
    return fail(e);
  }
}

/** "Perpanjang": extend a resting truck's auto-return window. */
export async function extendDown(truckId: string, window: string): Promise<DispatchResult> {
  try {
    const { carrierId, accountId } = await myCarrierContext();
    const r = await extendUnavailable(carrierId, truckId, safeWindow(window), accountId);
    if (!r.ok) return { ok: false, error: r.error };
    revalidatePath('/dashboard');
    return { ok: true, data: undefined };
  } catch (e) {
    return fail(e);
  }
}

/** "Libur hari ini": rest every available truck for the day. */
export async function fleetLiburAction(reason: string | null): Promise<DispatchResult<{ rested: number }>> {
  try {
    const { carrierId, accountId } = await myCarrierContext();
    const r = await fleetLibur(carrierId, safeReason(reason), accountId);
    if (!r.ok) return { ok: false, error: r.error };
    revalidatePath('/dashboard');
    return { ok: true, data: { rested: r.rested } };
  } catch (e) {
    return fail(e);
  }
}

/* --------------------- Phase F: carrier roster (Armada & Driver) ---------------- */
// A verified carrier self-serves its fleet here. Each add/edit lands the ITEM `pending`
// (Phase 0) → auto-unsourced (#6/#7) until admin re-approves in "Perubahan armada"; the
// carrier-level status is NEVER touched. Remove is a soft-delete with the in-use guard.

const KNOWN_FLEET_CODES = new Set(['field_locked', 'bank_locked', 'truck_in_use', 'driver_in_use']);

/** Fleet-aware error mapping: pass through the typed fleet codes (so the client shows Bahasa),
 *  friendly-ify a unique collision, else a generic logged failure. */
function fleetFail(e: unknown): { ok: false; error: string } {
  if (e instanceof AuthError) return { ok: false, error: e.code };
  if (isUniqueViolation(e)) return { ok: false, error: 'duplicate' };
  const code = e instanceof Error ? e.message : '';
  if (KNOWN_FLEET_CODES.has(code)) return { ok: false, error: code };
  logger('dashboard').error({ err: e }, 'roster action failed');
  return { ok: false, error: 'save_failed' };
}

export async function rosterCreateTruck(data: TruckInput): Promise<DispatchResult<{ id: string }>> {
  try {
    const id = await addTruck(await myCarrierId(), data);
    revalidatePath('/dashboard');
    return { ok: true, data: { id } };
  } catch (e) { return fleetFail(e); }
}
export async function rosterUpdateTruck(truckId: string, data: Partial<TruckInput>): Promise<DispatchResult> {
  try {
    await updateTruck(await myCarrierId(), truckId, data);
    revalidatePath('/dashboard');
    return { ok: true, data: undefined };
  } catch (e) { return fleetFail(e); }
}
export async function rosterDeleteTruck(truckId: string): Promise<DispatchResult> {
  try {
    await removeTruck(await myCarrierId(), truckId);
    revalidatePath('/dashboard');
    return { ok: true, data: undefined };
  } catch (e) { return fleetFail(e); }
}
export async function rosterCreateDriver(data: DriverInput): Promise<DispatchResult<{ id: string }>> {
  try {
    const id = await addDriver(await myCarrierId(), data);
    revalidatePath('/dashboard');
    return { ok: true, data: { id } };
  } catch (e) { return fleetFail(e); }
}
export async function rosterUpdateDriver(driverId: string, data: Partial<DriverInput>): Promise<DispatchResult> {
  try {
    await updateDriver(await myCarrierId(), driverId, data);
    revalidatePath('/dashboard');
    return { ok: true, data: undefined };
  } catch (e) { return fleetFail(e); }
}
export async function rosterDeleteDriver(driverId: string): Promise<DispatchResult> {
  try {
    await removeDriver(await myCarrierId(), driverId);
    revalidatePath('/dashboard');
    return { ok: true, data: undefined };
  } catch (e) { return fleetFail(e); }
}

/* --------------------- Phase P1: carrier rate card (Harga) ---------------- */
// Pricing is FREE self-serve (D1/D7) — auth-scoped to the caller's own carrier, NOT routed through
// any company-edit lock. Display + persist only (no money charge — gated on 1.6/1.9).

/** Save (replace) the carrier's rate card. Sanity: reject items dropped, soft-warn items ops-flagged. */
export async function saveRateCardAction(items: RateItemInput[]): Promise<DispatchResult<{ saved: number; flagged: number; rejected: number }>> {
  try {
    const carrierId = await myCarrierId();
    const r = await saveRateCard(carrierId, items);
    revalidatePath('/dashboard');
    return { ok: true, data: r };
  } catch (e) { return fail(e); }
}

/** Parse a free-text price blob into normalized rows the carrier confirms (wires @lintas/parser). */
export async function parseRateCardText(rawText: string): Promise<DispatchResult<{ rows: ParsedRateRow[] }>> {
  try {
    await myCarrierId(); // auth-gate
    return { ok: true, data: { rows: parseRateText(rawText) } };
  } catch (e) { return fail(e); }
}
