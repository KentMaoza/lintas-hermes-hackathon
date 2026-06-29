import { prisma } from '@/lib/db';
import {
  bestFitTruck, pickBestFitTrucks, rankMatches, truckTypesForClass,
  type CarrierMatch, type MatchTruck,
} from '@/lib/sourcing';
import { passesLengthGate, truckCapacity, type LoadRequirements } from '@/lib/cargo-requirements';
import type { TruckClassKey } from '@lintas/classifier';

/**
 * Capacity filter for the truck query. A positive weight means "must carry ≥ this much";
 * `weightTon <= 0` means the customer gave no tonnage — legitimate for volume-/length-bound
 * cargo (liquids in a tangki, long steel on a trailer) whose weight field is optional (D5).
 * We can't weight-match then, so we require only a *declared* capacity. Explicit on purpose:
 * it never silently passes every truck the way a bare `gte: 0` would, and a stray negative
 * (or NaN) can't disable the filter.
 */
function capacityWhere(weightTon: number) {
  return weightTon > 0 ? { gte: weightTon } : { not: null };
}

/**
 * Find carriers that can serve a load — enforcing the invariants in the DB query:
 *
 *  • #6 Verified-before-visible: only `Carrier.status = 'verified'` are considered.
 *  • #7 Bodong gate: only trucks with `verificationStatus = 'verified'` (which the
 *    admin gate sets only when rangka↔STNK matched) are eligible.
 *  • Capacity + class: the truck must be of an accepted type for the class and
 *    have `maxTon >= weightTon`.
 *
 * Returns one best-fit truck per carrier, ranked (scored carriers first, then
 * "Baru"). Soft-lock (one active Offer per truck) is applied at acceptance (M3),
 * not here — sourcing shows availability, not a reservation.
 *
 * `trucksNeeded` (M9, DECISIONS 1.5): a multi-truck order is filled by ONE carrier, so
 * only carriers with at least N suitable available trucks qualify. Default 1 = today's
 * single-truck behavior. The returned best-fit truck is representative (for display/price);
 * the carrier qualifies only with ≥ N.
 */
export async function findMatchingCarriers(
  cls: TruckClassKey,
  weightTon: number,
  trucksNeeded = 1,
  req?: Pick<LoadRequirements, 'volumeM3' | 'maxPieceLengthM'>,
): Promise<CarrierMatch[]> {
  const needed = Math.max(1, Math.floor(trucksNeeded));
  const types = truckTypesForClass(cls);
  if (types.length === 0) return [];

  // Verified-before-visible (#6): scope to verified carriers; pull only their
  // verified, in-service trucks of an accepted type with enough capacity (#7 + capacity).
  const carriers = await prisma.carrier.findMany({
    where: { status: 'verified' },
    select: { id: true, companyName: true, reputationScore: true },
  });
  if (carriers.length === 0) return [];

  const carrierIds = carriers.map((c) => c.id);
  const trucks = await prisma.truck.findMany({
    where: {
      carrierId: { in: carrierIds },
      verificationStatus: 'verified',
      type: { in: types },
      maxTon: capacityWhere(weightTon),
      // Only genuinely-available trucks are sourceable. A truck that is `pending`
      // (soft-locked by another order) or `on_job` is not offerable, and the
      // cascade relies on this so its candidate list is honest.
      state: 'available',
      // Soft-deleted trucks (Phase 0) are never sourceable.
      deletedAt: null,
    },
    select: { id: true, carrierId: true, type: true, maxTon: true, bakP: true, bakL: true, bakT: true, plate: true },
  });

  // K5 / Wave 4: length gate — per-piece hard eligibility (fail-open when bak dims unknown).
  const lengthFiltered = (req?.maxPieceLengthM ?? 0) > 0
    ? trucks.filter((t) => passesLengthGate(
        { weightTon, volumeM3: req!.volumeM3, maxPieceLengthM: req!.maxPieceLengthM },
        truckCapacity(t),
      ))
    : trucks;

  const byCarrier = new Map<string, MatchTruck[]>();
  for (const t of lengthFiltered) {
    const list = byCarrier.get(t.carrierId) ?? [];
    list.push({ id: t.id, type: t.type, maxTon: t.maxTon, bakP: t.bakP, bakL: t.bakL, bakT: t.bakT, plate: t.plate });
    byCarrier.set(t.carrierId, list);
  }

  const matches: CarrierMatch[] = [];
  for (const c of carriers) {
    const fleet = byCarrier.get(c.id);
    if (!fleet || fleet.length < needed) continue; // needs ≥ N suitable available trucks (M9)
    const truck = bestFitTruck(fleet, weightTon);
    if (!truck) continue;
    matches.push({ carrier: { id: c.id, companyName: c.companyName, reputationScore: c.reputationScore }, truck });
  }
  return rankMatches(matches);
}

/**
 * The N best-fit truck ids a verified carrier can offer for a load RIGHT NOW —
 * verified, in-service (`state='available'`), of an accepted type for the class, with
 * capacity. The hinge (M9) calls this to know WHICH N trucks to lock for an offer.
 * Returns up to N ids (fewer if the carrier no longer has enough available — the
 * caller then fails/cascades). Enforces #6 (carrier verified) + #7 (truck verified),
 * mirroring `findMatchingCarriers`, so a soft-locked / on-job / unverified truck is
 * never returned. Live read — availability can still change before the lock txn runs;
 * that race is caught by the conditional `available→pending` flip there.
 */
export async function availableTruckIdsForCarrier(
  carrierId: string,
  cls: TruckClassKey,
  weightTon: number,
  n: number,
  req?: Pick<LoadRequirements, 'volumeM3' | 'maxPieceLengthM'>,
): Promise<string[]> {
  const need = Math.max(1, Math.floor(n));
  const types = truckTypesForClass(cls);
  if (types.length === 0) return [];
  // #6: only a verified carrier can be sourced.
  const carrier = await prisma.carrier.findFirst({ where: { id: carrierId, status: 'verified' }, select: { id: true } });
  if (!carrier) return [];
  const trucks = await prisma.truck.findMany({
    where: { carrierId, verificationStatus: 'verified', type: { in: types }, maxTon: capacityWhere(weightTon), state: 'available', deletedAt: null },
    select: { id: true, type: true, maxTon: true, bakP: true, bakL: true, bakT: true, plate: true },
  });
  const eligible = (req?.maxPieceLengthM ?? 0) > 0
    ? trucks.filter((t) => passesLengthGate(
        { weightTon, volumeM3: req!.volumeM3, maxPieceLengthM: req!.maxPieceLengthM },
        truckCapacity(t),
      ))
    : trucks;
  return pickBestFitTrucks(eligible, weightTon, need).map((t) => t.id);
}
