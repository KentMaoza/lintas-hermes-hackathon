'use server';

import { revalidatePath } from 'next/cache';
import { prisma } from '@/lib/db';
import { requireAdmin, AuthError } from '@/lib/auth';
import { evaluateGate, nextStatus, driverMissing } from '@/lib/onboarding';
import { disbursePayout, holdPayout, resolvePayout } from '@/lib/settlement-repo';
import { safePostSystemMessage } from '@/lib/system-channel-repo';
import { noticeCarrierVerification, noticeTruckVerification, noticeDriverVerification } from '@/lib/system-notify';
import { captureError } from '@/lib/observability';

/**
 * Lintas verification-gate actions (admin only). Implements DATA-MODEL §2:
 * submitted ─confirm─▶ verified (sets verifiedAt → visible in sourcing, #6)
 * submitted ─reject──▶ draft (with reasons)
 * Per-truck bodong cross-check (rangka↔STNK) sets the invariant-#7 gate flag.
 */

export type AdminResult<T = void> =
  | { ok: true; data: T }
  | { ok: false; error: string };

function fail(e: unknown): AdminResult<never> {
  if (e instanceof AuthError) return { ok: false, error: e.code };
  captureError(e, 'admin');
  return { ok: false, error: e instanceof Error ? e.message : 'unknown_error' };
}

/** Set the bodong cross-check result for one truck (rangka matches STNK?). */
export async function setBodongCheck(truckId: string, matches: boolean): Promise<AdminResult> {
  try {
    const admin = await requireAdmin();
    const truck = await prisma.truck.update({
      where: { id: truckId },
      data: {
        bodongRangkaMatchesStnk: matches,
        bodongCheckedBy: admin.phone,
        bodongCheckedAt: new Date(),
        // invariant #7: a truck verifies only if rangka matches STNK
        verificationStatus: matches ? 'verified' : 'rejected',
      },
    });
    // Lintas channel: tell the carrier the bodong result for this truck (non-fatal, plate-only).
    const tn = noticeTruckVerification(truck.plate, matches);
    await safePostSystemMessage(truck.carrierId, tn.body, tn.dedupKey);
    revalidatePath('/admin');
    return { ok: true, data: undefined };
  } catch (e) {
    return fail(e);
  }
}

/**
 * Set a single driver's verification (Phase F — the missing per-DRIVER gate). Before this,
 * NOTHING in production flipped `Driver.verificationStatus→verified` (only `setBodongCheck`
 * wrote `Truck.verificationStatus`), so a self-added/edited driver could never become
 * assignable. Verifying requires the driver's data to be complete (KTP/SIM/PJ) — the same
 * `driverMissing` rule the carrier-level gate uses. Works for both the submitted-carrier review
 * and the verified-carrier "Perubahan armada" change queue.
 */
export async function setDriverVerification(driverId: string, verified: boolean): Promise<AdminResult<{ reasons: string[] }>> {
  try {
    await requireAdmin();
    const driver = await prisma.driver.findUniqueOrThrow({ where: { id: driverId } });
    if (verified) {
      const missing = driverMissing(driver);
      if (missing.length) return { ok: true, data: { reasons: missing } }; // incomplete — not verified
    }
    await prisma.driver.update({
      where: { id: driverId },
      data: { verificationStatus: verified ? 'verified' : 'rejected' },
    });
    // Lintas channel: tell the carrier this driver's verification result (non-fatal, name-only).
    const dn = noticeDriverVerification(driver.name, verified);
    await safePostSystemMessage(driver.carrierId, dn.body, dn.dedupKey);
    revalidatePath('/admin');
    return { ok: true, data: { reasons: [] } };
  } catch (e) {
    return fail(e);
  }
}

/** Confirm a submitted carrier → verified (only if the gate passes). */
export async function confirmCarrier(carrierId: string): Promise<AdminResult<{ verified: boolean; reasons: string[] }>> {
  try {
    await requireAdmin();
    const [carrier, trucks, drivers] = await Promise.all([
      prisma.carrier.findUniqueOrThrow({ where: { id: carrierId } }),
      // Exclude soft-deleted trucks/drivers (Phase 0): a removed bad truck/driver must
      // NOT keep the carrier from verifying (`evaluateGate` requires EVERY row to pass).
      prisma.truck.findMany({ where: { carrierId, deletedAt: null } }),
      prisma.driver.findMany({ where: { carrierId, deletedAt: null } }),
    ]);
    const gate = evaluateGate(carrier, trucks, drivers);
    if (!gate.pass) return { ok: true, data: { verified: false, reasons: gate.reasons } };

    const next = nextStatus(carrier.status, 'confirm');
    if (!next) return { ok: false, error: 'carrier_not_confirmable' };
    await prisma.carrier.update({
      where: { id: carrierId },
      data: { status: next, verifiedAt: new Date(), rejectionReason: null },
    });
    // Lintas channel: the onboarding-completion notification (non-fatal). No dedupKey — re-verify always notifies.
    const cn = noticeCarrierVerification(true);
    await safePostSystemMessage(carrierId, cn.body, cn.dedupKey);
    revalidatePath('/admin');
    return { ok: true, data: { verified: true, reasons: [] } };
  } catch (e) {
    return fail(e);
  }
}

/** Reject a submitted carrier → back to draft with a reason. */
export async function rejectCarrier(carrierId: string, reason: string): Promise<AdminResult> {
  try {
    await requireAdmin();
    const carrier = await prisma.carrier.findUniqueOrThrow({ where: { id: carrierId } });
    const next = nextStatus(carrier.status, 'reject');
    if (!next) return { ok: false, error: 'carrier_not_rejectable' };
    const finalReason = reason || 'Data perlu diperbaiki.';
    await prisma.carrier.update({
      where: { id: carrierId },
      data: { status: next, rejectionReason: finalReason },
    });
    // Lintas channel: tell the carrier what to fix (non-fatal). No dedupKey — each rejection notifies.
    const cn = noticeCarrierVerification(false, finalReason);
    await safePostSystemMessage(carrierId, cn.body, cn.dedupKey);
    revalidatePath('/admin');
    return { ok: true, data: undefined };
  } catch (e) {
    return fail(e);
  }
}

/* ----------------------------- M6: payout ops (admin) ------------------------- */

/** Disburse a pending payout (manual, gated on customer_paid — invariant #4). */
export async function disbursePayoutAction(payoutId: string): Promise<AdminResult> {
  try {
    await requireAdmin();
    const r = await disbursePayout(payoutId);
    if (!r.ok) return { ok: false, error: r.error };
    revalidatePath('/admin');
    return { ok: true, data: undefined };
  } catch (e) {
    return fail(e);
  }
}

/** Open a dispute hold on a payout (pending → held). */
export async function holdPayoutAction(payoutId: string): Promise<AdminResult> {
  try {
    await requireAdmin();
    const r = await holdPayout(payoutId);
    if (!r.ok) return { ok: false, error: r.error };
    revalidatePath('/admin');
    return { ok: true, data: undefined };
  } catch (e) {
    return fail(e);
  }
}

/** Resolve a dispute in the carrier's favour and disburse (held → paid, gated). */
export async function resolvePayoutAction(payoutId: string): Promise<AdminResult> {
  try {
    await requireAdmin();
    const r = await resolvePayout(payoutId);
    if (!r.ok) return { ok: false, error: r.error };
    revalidatePath('/admin');
    return { ok: true, data: undefined };
  } catch (e) {
    return fail(e);
  }
}

/**
 * Generate a short-lived presigned GET URL for a stored photo (admin-only).
 * Returns null for stub:// refs (dev) or when STORAGE_LIVE is off.
 * The URL is valid for 15 minutes — open it immediately in a new tab.
 */
export async function getPhotoUrl(fileRef: string): Promise<string | null> {
  try {
    await requireAdmin();
    const { storage } = await import('@/vendors/storage');
    return storage.getPhotoUrl(fileRef, 900);
  } catch {
    return null;
  }
}
