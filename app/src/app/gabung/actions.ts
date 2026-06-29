'use server';

import { revalidatePath } from 'next/cache';
import { requireSession, AuthError } from '@/lib/auth';
import { isUniqueViolation } from '@/lib/prisma-errors';
import { logger } from '@/lib/log';
import { captureError } from '@/lib/observability';
import {
  getOrCreateDraftCarrier, getMyCarrier,
  updateCompany, addTruck, updateTruck, removeTruck,
  addDriver, updateDriver, removeDriver, submitForReview, recordTermsAccepted,
  type CompanyInput, type TruckInput, type DriverInput, type CarrierWithFleet,
} from '@/lib/carrier-repo';

const alog = logger('onboarding');

/** Domain error codes the client maps to Bahasa (mirrors the masuk/login pattern). */
const KNOWN_ERROR_CODES = new Set([
  'carrier_not_submittable',
  // Phase 0 field-scoped editability (D7): legal identity + money routing lock post-draft;
  // a truck/driver that's in use can't be removed.
  'field_locked', 'bank_locked', 'truck_in_use', 'driver_in_use',
]);

/**
 * Onboarding server actions (carrier side). Each one is auth-gated: it resolves
 * the logged-in account's draft carrier, so a caller can only ever mutate their
 * own onboarding record. Edits are rejected once status leaves `draft`
 * (enforced in carrier-repo).
 */

export type ActionResult<T = void> =
  | { ok: true; data: T }
  | { ok: false; error: string; detail?: unknown };

async function myCarrierId(): Promise<string> {
  const s = await requireSession();
  const c = await getOrCreateDraftCarrier(s.accountId);
  return c.id;
}

/**
 * Map an onboarding error to a STABLE code the client renders in Bahasa — never the raw
 * `e.message` (which could be a Prisma constraint string in English, leaking internals to a
 * low-literacy dispatcher). Known domain codes pass through; a unique-violation (e.g. a driver
 * join-code / account collision) becomes a friendly "already registered"; anything else is
 * logged server-side and returned as a generic `save_failed`.
 */
function fail(e: unknown): ActionResult<never> {
  if (e instanceof AuthError) return { ok: false, error: e.code };
  if (isUniqueViolation(e)) return { ok: false, error: 'duplicate' };
  const code = e instanceof Error ? e.message : '';
  if (KNOWN_ERROR_CODES.has(code)) return { ok: false, error: code };
  captureError(e, 'gabung');
  alog.error({ err: e }, 'onboarding action failed');
  return { ok: false, error: 'save_failed' };
}

export async function loadMyCarrier(): Promise<ActionResult<CarrierWithFleet>> {
  try {
    const s = await requireSession();
    const c = await getOrCreateDraftCarrier(s.accountId);
    return { ok: true, data: c };
  } catch (e) {
    return fail(e);
  }
}

export async function saveCompany(data: Partial<CompanyInput>): Promise<ActionResult> {
  try {
    await updateCompany(await myCarrierId(), data);
    revalidatePath('/gabung');
    return { ok: true, data: undefined };
  } catch (e) {
    return fail(e);
  }
}

export async function createTruck(data: TruckInput): Promise<ActionResult<{ id: string }>> {
  try {
    const id = await addTruck(await myCarrierId(), data);
    revalidatePath('/gabung');
    return { ok: true, data: { id } };
  } catch (e) {
    return fail(e);
  }
}

export async function editTruck(truckId: string, data: Partial<TruckInput>): Promise<ActionResult> {
  try {
    await updateTruck(await myCarrierId(), truckId, data);
    revalidatePath('/gabung');
    return { ok: true, data: undefined };
  } catch (e) {
    return fail(e);
  }
}

export async function deleteTruck(truckId: string): Promise<ActionResult> {
  try {
    await removeTruck(await myCarrierId(), truckId);
    revalidatePath('/gabung');
    return { ok: true, data: undefined };
  } catch (e) {
    return fail(e);
  }
}

export async function createDriver(data: DriverInput): Promise<ActionResult<{ id: string }>> {
  try {
    const id = await addDriver(await myCarrierId(), data);
    revalidatePath('/gabung');
    return { ok: true, data: { id } };
  } catch (e) {
    return fail(e);
  }
}

export async function editDriver(driverId: string, data: Partial<DriverInput>): Promise<ActionResult> {
  try {
    await updateDriver(await myCarrierId(), driverId, data);
    revalidatePath('/gabung');
    return { ok: true, data: undefined };
  } catch (e) {
    return fail(e);
  }
}

export async function deleteDriver(driverId: string): Promise<ActionResult> {
  try {
    await removeDriver(await myCarrierId(), driverId);
    revalidatePath('/gabung');
    return { ok: true, data: undefined };
  } catch (e) {
    return fail(e);
  }
}

export async function submitOnboarding(): Promise<ActionResult<{ submitted: boolean; readiness: unknown }>> {
  try {
    const result = await submitForReview(await myCarrierId());
    revalidatePath('/gabung');
    return { ok: true, data: { submitted: result.ok, readiness: result.readiness } };
  } catch (e) {
    return fail(e);
  }
}

/**
 * Record the dispatcher's agreement to the Lintas cooperation terms (Wave 5 / D5).
 * Idempotent: re-tapping the checkbox just overwrites `termsAcceptedAt` with the
 * current timestamp (harmless). The submit gate checks this in `readyToSubmit`.
 */
export async function acceptTerms(): Promise<ActionResult> {
  try {
    await recordTermsAccepted(await myCarrierId());
    revalidatePath('/gabung');
    return { ok: true, data: undefined };
  } catch (e) {
    return fail(e);
  }
}

/**
 * Request a presigned PUT URL so the client can upload a photo directly to R2
 * (bytes never pass through the app server). With STORAGE_LIVE=false the stub
 * returns a fake ref and no URL — the client skips the fetch and treats the ref
 * as already stored (dev/test behaviour is unchanged).
 */
export async function uploadDoc(
  kind: string,
  contentType?: string,
): Promise<ActionResult<{ ref: string; presignedUrl?: string }>> {
  try {
    await requireSession();
    const { storage } = await import('@/vendors/storage');
    const { fileRef, presignedPutUrl } = await storage.putPhoto({ kind, contentType });
    return { ok: true, data: { ref: fileRef, presignedUrl: presignedPutUrl } };
  } catch (e) {
    return fail(e);
  }
}

void getMyCarrier; // reserved for read-only callers in later milestones
