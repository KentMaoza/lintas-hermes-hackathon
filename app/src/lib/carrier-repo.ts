import { prisma } from '@/lib/db';
import { genId } from '@/lib/ids';
import { isUniqueViolation } from '@/lib/prisma-errors';
import { generateJoinCode, readyToSubmit, nextStatus } from '@/lib/onboarding';
import { checkCompanyEdit } from '@/lib/policy';
import type { Carrier, Truck, Driver } from '@/generated/prisma';

/** Shipment states that hold a truck/driver as "in use" (the driver soft-lock states). */
const ACTIVE_SHIPMENT_STATES = ['assigned', 'loading', 'in_transit'] as const;

export interface CarrierWithFleet extends Carrier {
  trucks: Truck[];
  drivers: Driver[];
}

/** The carrier draft for an account, with its fleet + drivers (creates if none). */
export async function getOrCreateDraftCarrier(accountId: string, companyName = ''): Promise<CarrierWithFleet> {
  const existing = await prisma.carrier.findUnique({ where: { accountId } });
  const carrier =
    existing ??
    (await prisma.carrier.create({ data: { id: genId('carrier'), accountId, companyName, status: 'draft' } }));
  return withFleet(carrier.id);
}

export async function getMyCarrier(accountId: string): Promise<CarrierWithFleet | null> {
  const carrier = await prisma.carrier.findUnique({ where: { accountId } });
  return carrier ? withFleet(carrier.id) : null;
}

async function withFleet(carrierId: string): Promise<CarrierWithFleet> {
  const [carrier, trucks, drivers] = await Promise.all([
    prisma.carrier.findUniqueOrThrow({ where: { id: carrierId } }),
    // Soft-deleted rows (Phase 0) never show in the fleet view.
    prisma.truck.findMany({ where: { carrierId, deletedAt: null }, orderBy: { createdAt: 'asc' } }),
    prisma.driver.findMany({ where: { carrierId, deletedAt: null }, orderBy: { createdAt: 'asc' } }),
  ]);
  return { ...carrier, trucks, drivers };
}

export type CompanyInput = Pick<
  Carrier,
  'companyName' | 'npwp' | 'nib' | 'payoutBankName' | 'payoutBankAcctNo' | 'payoutBankAcctName' | 'picName' | 'picPhone'
>;
/**
 * Update company fields, field-scoped (Phase 0, D7). Each incoming key is checked against
 * the editability policy for the carrier's current status: legal identity + money routing
 * lock once the carrier leaves `draft` (→ `field_locked` / `bank_locked`); contact
 * (picName/picPhone) stays editable in every status. The whole payload is rejected if ANY
 * field is locked, so a mixed contact+bank edit can't sneak the bank field through.
 */
export async function updateCompany(carrierId: string, data: Partial<CompanyInput>): Promise<void> {
  const c = await prisma.carrier.findUniqueOrThrow({ where: { id: carrierId } });
  const locked = checkCompanyEdit(Object.keys(data), c.status);
  if (locked) throw new Error(locked); // 'field_locked' | 'bank_locked'
  // Atomic against a status change between the policy check and the write: pin the update to
  // the status we validated. If an admin confirms the carrier (draft→verified) in that window,
  // the WHERE no longer matches → P2025 → a transient `save_failed` the caller retries on
  // (re-reading the now-current status), instead of silently writing a field the new status locks.
  await prisma.carrier.update({ where: { id: carrierId, status: c.status }, data });
}

export type TruckInput = Pick<
  Truck,
  | 'type' | 'typeCustomName' | 'maxTon' | 'bakP' | 'bakL' | 'bakT' | 'kondisi' | 'catatan'
  | 'plate' | 'stnkValidUntil' | 'nomorRangka' | 'enginePhotoRef' | 'kirNo' | 'kirValidUntil'
> & {
  // Vehicle photos — collected but optional at submit (D6; BUILD-PLAN-GABUNG-CARRIER Wave 2).
  // Optional in TruckInput so legacy callers that don't supply photos still compile; the form
  // path (buildTruckInput → addTruck/editTruck) explicitly sets them from the uploaded refs.
  stnkPhotoRef?: string | null;
  frontPhotoRef?: string | null;
  leftPhotoRef?: string | null;
  rightPhotoRef?: string | null;
  rearPhotoRef?: string | null;
};
/** Truck fields the bodong gate (#7) + STNK/KIR validity judge — editing any of them clears
 *  the bodong cross-check so admin re-runs rangka↔STNK before the item can re-verify (Phase F). */
const VERIFICATION_BEARING_TRUCK_FIELDS = ['plate', 'stnkValidUntil', 'stnkPhotoRef', 'nomorRangka', 'enginePhotoRef', 'kirNo', 'kirValidUntil'] as const;
/**
 * Add a truck. Open to a verified carrier too (Phase 0, D7) — NOT gated on `draft`. The
 * new truck lands `verificationStatus: 'pending'` (schema default), so it is auto-unsourced
 * (#6/#7) until an admin re-approves it; the carrier-level `status` is never touched.
 */
export async function addTruck(carrierId: string, data: TruckInput): Promise<string> {
  const id = genId('truck');
  await prisma.truck.create({ data: { id, carrierId, ...data } });
  return id;
}
/**
 * Edit a truck. Open to a verified carrier (Phase 0, D7). Conservative Phase-0 default:
 * any edit reverts the item to `verificationStatus: 'pending'` (hide-on-edit), so a changed
 * truck drops out of sourcing until an admin re-approves — #6-safe without ever mutating the
 * carrier-level status. (Phase F/D6 layers the HIDE-vs-KEEP-SHOWING choice + bodong re-run.)
 */
export async function updateTruck(carrierId: string, truckId: string, data: Partial<TruckInput>): Promise<void> {
  // A verification-bearing edit (plate/STNK/rangka/engine/KIR) also clears the bodong check so
  // admin must re-run rangka↔STNK before re-verify (#7). A non-doc edit (catatan/maxTon) keeps
  // the bodong result but still reverts the item to pending (re-approval, #6-safe).
  const touchesVerification = Object.keys(data).some((k) => (VERIFICATION_BEARING_TRUCK_FIELDS as readonly string[]).includes(k));
  await prisma.truck.update({
    where: { id: truckId, carrierId },
    data: {
      ...data,
      verificationStatus: 'pending',
      ...(touchesVerification ? { bodongRangkaMatchesStnk: null, bodongCheckedBy: null, bodongCheckedAt: null } : {}),
    },
  });
}
/**
 * Remove a truck — SOFT delete (DATA-MODEL §0), never a hard `prisma.delete`. Rejects with
 * `truck_in_use` while the truck is soft-locked / on a job / held by a pending offer (#1/#5),
 * so a remove can never strand active work. Idempotent: a missing/already-removed/not-owned
 * truck is a no-op. Also parks the truck `offline` defensively (belt-and-suspenders with the
 * `deletedAt: null` sourcing filters).
 */
export async function removeTruck(carrierId: string, truckId: string): Promise<void> {
  const truck = await prisma.truck.findFirst({
    where: { id: truckId, carrierId, deletedAt: null },
    select: { id: true, state: true, currentShipmentId: true },
  });
  if (!truck) return; // not found / not owned / already removed
  // Rich pre-check (clean `truck_in_use` for the common case, incl. an `available` truck held
  // by a pending offer via OfferTruck — which the state guard below can't see).
  if (await isTruckInUse(truckId, truck.state, truck.currentShipmentId)) throw new Error('truck_in_use');
  // Race backstop: a customer booking (startHinge → lockTrucksForOffer) can flip this truck
  // `available→pending` in the window between the pre-check and this write — a DIFFERENT actor.
  // Guard the write on a removable state (conditional updateMany + count check, the same
  // discipline as lockTrucksForOffer) so a concurrent soft-lock is never clobbered into an
  // offline+deleted truck that orphans a live offer (#5). count≠1 ⇒ it was just taken.
  const res = await prisma.truck.updateMany({
    where: { id: truckId, carrierId, deletedAt: null, state: { in: ['available', 'offline'] } },
    data: { deletedAt: new Date(), state: 'offline' },
  });
  if (res.count !== 1) throw new Error('truck_in_use');
}

export type DriverInput = Pick<
  Driver,
  'name' | 'phone' | 'ktpNo' | 'simType' | 'penanggungJawabName' | 'defaultTruckId'
> & {
  /** SIM validity date — already in schema; optional (not gate-required). */
  simValidUntil?: Date | null;
  /** KTP photo — already in schema; optional at submit (D6). */
  ktpPhotoRef?: string | null;
  /** SIM photo — Wave 3 migration; optional at submit (D6). */
  simPhotoRef?: string | null;
};
/**
 * Add a driver. Open to a verified carrier too (Phase 0, D7). Lands
 * `verificationStatus: 'pending'` (schema default) → not assignable until an admin
 * re-approves (closes the latent "nothing flips Driver.verificationStatus" gap in Phase F);
 * the carrier-level status is never touched.
 */
export async function addDriver(carrierId: string, data: DriverInput): Promise<string> {
  const id = genId('driver');
  await createDriverWithJoinCode(id, carrierId, data);
  return id;
}
/**
 * Edit a driver. Open to a verified carrier (Phase 0, D7). Conservative Phase-0 default:
 * any edit reverts the item to `verificationStatus: 'pending'` (hide-on-edit) → drops from
 * the assign dropdown until an admin re-approves; carrier-level status untouched.
 */
export async function updateDriver(carrierId: string, driverId: string, data: Partial<DriverInput>): Promise<void> {
  await prisma.driver.update({ where: { id: driverId, carrierId }, data: { ...data, verificationStatus: 'pending' } });
}
/**
 * Remove a driver — SOFT delete (DATA-MODEL §0), never a hard `prisma.delete`. Rejects with
 * `driver_in_use` while the driver is on an active shipment or held by a pending offer (#1),
 * so a remove can never strand active work. Idempotent: a missing/already-removed/not-owned
 * driver is a no-op.
 */
export async function removeDriver(carrierId: string, driverId: string): Promise<void> {
  const driver = await prisma.driver.findFirst({ where: { id: driverId, carrierId, deletedAt: null }, select: { id: true } });
  if (!driver) return; // not found / not owned / already removed
  if (await isDriverInUse(driverId)) throw new Error('driver_in_use');
  // No state-guard race backstop here (unlike removeTruck): the only path that locks a driver
  // (acceptAndAssign creating an active shipment) is the SAME carrier dispatcher who removes —
  // not a cross-actor customer booking — and a driver has no local lock-state column to guard
  // on. Even in a hypothetical race the outcome is benign: the driver completes their active
  // trip via the unchanged join code and simply drops from the roster (no orphaned offer).
  await prisma.driver.updateMany({ where: { id: driverId, carrierId, deletedAt: null }, data: { deletedAt: new Date() } });
}

/* ---------------------------------------------------------------- in-use guards (#1/#5) */

/**
 * Is a truck currently committed to work (so it can't be removed)? True when it's
 * soft-locked or on a job (`state` pending/on_job, the authoritative truck lock), or has a
 * `currentShipmentId`, or — belt-and-suspenders — an active shipment references it, or a
 * pending offer holds it (as the representative truck or via an `OfferTruck` row).
 */
async function isTruckInUse(truckId: string, state: string, currentShipmentId: string | null): Promise<boolean> {
  if (state === 'pending' || state === 'on_job') return true;
  if (currentShipmentId) return true;
  const activeShipment = await prisma.shipment.findFirst({
    where: { truckId, state: { in: [...ACTIVE_SHIPMENT_STATES] } },
    select: { id: true },
  });
  if (activeShipment) return true;
  const repOffer = await prisma.offer.findFirst({ where: { truckId, state: 'pending' }, select: { id: true } });
  if (repOffer) return true;
  const held = await prisma.offerTruck.findMany({ where: { truckId }, select: { offerId: true } });
  if (held.length === 0) return false;
  const pendingHolder = await prisma.offer.findFirst({
    where: { id: { in: held.map((h) => h.offerId) }, state: 'pending' },
    select: { id: true },
  });
  return pendingHolder !== null;
}

/**
 * Is a driver currently committed to work (so they can't be removed)? True when they're on
 * an active shipment (the soft-lock states) or held by a pending offer (`Offer.driverId` —
 * legacy/usually null in M9, where drivers attach at accept, but checked for safety).
 */
async function isDriverInUse(driverId: string): Promise<boolean> {
  const activeShipment = await prisma.shipment.findFirst({
    where: { driverId, state: { in: [...ACTIVE_SHIPMENT_STATES] } },
    select: { id: true },
  });
  if (activeShipment) return true;
  const pendingOffer = await prisma.offer.findFirst({ where: { driverId, state: 'pending' }, select: { id: true } });
  return pendingOffer !== null;
}

/** Create a driver, retrying on the (rare) join-code collision. */
async function createDriverWithJoinCode(id: string, carrierId: string, data: DriverInput): Promise<void> {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      await prisma.driver.create({ data: { id, carrierId, joinCode: generateJoinCode(), ...data } });
      return;
    } catch (e) {
      if (isUniqueViolation(e) && attempt < 4) continue;
      throw e;
    }
  }
}

/**
 * Record the dispatcher's explicit agreement to the cooperation terms (Wave 5 / D5).
 * Called from the `acceptTerms` onboarding action (auth-scoped — only the carrier's own
 * account reaches here). Idempotent: a re-tap overwrites with the current timestamp.
 */
export async function recordTermsAccepted(carrierId: string): Promise<void> {
  // Guard on draft: a carrier that has already submitted/been verified can't re-stamp terms.
  await prisma.carrier.updateMany({ where: { id: carrierId, status: 'draft' }, data: { termsAcceptedAt: new Date() } });
}

/** Submit the carrier for the Lintas verification gate (draft → submitted). */
export async function submitForReview(carrierId: string): Promise<{ ok: boolean; readiness: ReturnType<typeof readyToSubmit> }> {
  const cwf = await withFleet(carrierId);
  const readiness = readyToSubmit(cwf, cwf.trucks, cwf.drivers);
  if (!readiness.ok) return { ok: false, readiness };
  const next = nextStatus(cwf.status, 'submit');
  if (!next) throw new Error('carrier_not_submittable');
  await prisma.carrier.update({
    where: { id: carrierId },
    data: { status: next, submittedAt: new Date(), rejectionReason: null },
  });
  return { ok: true, readiness };
}
