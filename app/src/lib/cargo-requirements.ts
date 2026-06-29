/**
 * Pure cargo-load ↔ truck-capacity model (Wave 4 / K5, DECISIONS rev 36).
 *
 * Three gates drive matching (BUILD-PLAN-KIRIM-FLOW.md §K5):
 *   Weight  — divisible; drives N trucks: ceil(total ÷ truck.maxTon)
 *   Volume  — divisible; drives N trucks: ceil(total ÷ deck volume × PACKING_FACTOR)
 *   Length  — per-piece HARD gate; eligibility only (a 12 m H-beam can't be split across trucks)
 *
 * No DB, no vendor imports — safe on both server and client bundles.
 */
import type { CargoItemsPayload } from './customer-repo';
import type { TruckClassKey } from '@lintas/classifier';

/** Usable deck volume = geometric deck volume × this (pilot-tunable constant; 1.10 family). */
export const PACKING_FACTOR = 0.6;

/** Typical per-truck payload by class — for the K2 AI-suggested truck count on the cargo step
 *  (before real truck specs are known from matched carriers). Launch approximations; tune with pilot data. */
const TYPICAL_MAXTON: Record<TruckClassKey, number> = {
  lowbed: 50, trailer_panjang: 20, tronton: 15, tronton_dump: 12,
  dump_truck: 8, fuso: 8, pickup: 2, flatbed: 10, tangki: 10,
};

/** Typical usable deck volume (m³, already × PACKING_FACTOR). null = flat / cylindrical deck — no bak walls. */
const TYPICAL_DECK_VOL_M3: Record<TruckClassKey, number | null> = {
  lowbed: null, trailer_panjang: null, flatbed: null, tangki: null,
  tronton: 32,        // ≈ 9.5 × 2.4 × 2.4 × 0.6
  tronton_dump: 12,   // ≈ 6.0 × 2.3 × 1.5 × 0.6
  dump_truck: 8,      // ≈ 5.0 × 2.2 × 1.2 × 0.6
  fuso: 18,           // ≈ 7.0 × 2.2 × 2.0 × 0.6
  pickup: 2,          // ≈ 2.0 × 1.5 × 1.0 × 0.6
};

/** Requirements derived from the customer's cargo payload (all normalised to SI units). */
export interface LoadRequirements {
  /** Total weight in tons; 0 = unknown or not weight-governed. */
  weightTon: number;
  /** Total volume in m³; 0 = N/A. */
  volumeM3: number;
  /** Longest single piece in metres; 0 = N/A. When > 0 this is a HARD eligibility gate on
   *  the truck's bakP — a piece that is too long cannot be split by adding more trucks. */
  maxPieceLengthM: number;
}

/** A truck's capacity expressed for matching purposes. */
export interface TruckCapacity {
  /** Declared max payload in tons; null = not on record. */
  weightTon: number | null;
  /** Usable deck volume (m³, already × PACKING_FACTOR); null = bak dims not declared. */
  deckVolM3: number | null;
  /** Deck length in metres (= bakP); null = not declared. */
  deckLengthM: number | null;
}

/**
 * Derive load requirements from the persisted cargoItems payload.
 * All cargo P/L/T inputs are in cm; this function normalises to metres/m³.
 */
export function loadRequirements(payload: CargoItemsPayload | null | undefined): LoadRequirements {
  if (!payload) return { weightTon: 0, volumeM3: 0, maxPieceLengthM: 0 };

  if (payload.mode === 'unit') {
    let weightTon = 0, volumeM3 = 0, maxPieceLengthM = 0;
    for (const it of payload.items) {
      const qty = it.qty ?? 0;
      // Weight: always accumulate (dimensi items may supply optional weightKg)
      weightTon += (qty * (it.weightKg ?? 0)) / 1000;
      // Volume + length: only from dimensi items with all three dims > 0
      if (it.ukur === 'dimensi') {
        const pM = (it.p ?? 0) / 100;
        const lM = (it.l ?? 0) / 100;
        const tM = (it.t ?? 0) / 100;
        if (pM > 0 && lM > 0 && tM > 0) {
          volumeM3 += qty * pM * lM * tM;
          // Length gate = longest single-piece dimension (orient optimally along deck)
          maxPieceLengthM = Math.max(maxPieceLengthM, pM, lM, tM);
        }
      }
    }
    return { weightTon, volumeM3, maxPieceLengthM };
  }

  if (payload.mode === 'panjang') {
    const m = payload.measures;
    // panjangM is already in metres; length governs eligibility, not volume
    return {
      weightTon: Number(m.panjangBerat) || 0,
      volumeM3: 0,
      maxPieceLengthM: Number(m.panjangM) || 0,
    };
  }

  if (payload.mode === 'volume') {
    const m = payload.measures;
    let volumeM3 = Number(m.volVal) || 0;
    if ((m.volUnit as string) === 'liter') volumeM3 /= 1000;
    return { weightTon: Number(m.volBerat) || 0, volumeM3, maxPieceLengthM: 0 };
  }

  if (payload.mode === 'berat') {
    const m = payload.measures;
    return { weightTon: Number(m.beratTon) || 0, volumeM3: 0, maxPieceLengthM: 0 };
  }

  if (payload.mode === 'curah') {
    const m = payload.measures;
    return { weightTon: Number(m.bulkTon) || 0, volumeM3: Number(m.bulkVol) || 0, maxPieceLengthM: 0 };
  }

  return { weightTon: 0, volumeM3: 0, maxPieceLengthM: 0 };
}

/** Derive a truck's matching capacity from its stored specs. */
export function truckCapacity(truck: {
  maxTon: number | null;
  bakP: number | null;
  bakL: number | null;
  bakT: number | null;
}): TruckCapacity {
  const hasBak = truck.bakP != null && truck.bakL != null && truck.bakT != null;
  return {
    weightTon: truck.maxTon,
    deckVolM3: hasBak ? truck.bakP! * truck.bakL! * truck.bakT! * PACKING_FACTOR : null,
    deckLengthM: truck.bakP ?? null,
  };
}

/**
 * Number of trucks of this type needed for ONE carrier to cover the load.
 * Weight and volume are divisible across trucks; returns 1 when no constraint is computable.
 * The length gate is eligibility-only — call `passesLengthGate` separately.
 */
export function trucksNeededFor(req: LoadRequirements, cap: TruckCapacity): number {
  let n = 1;
  if (req.weightTon > 0 && cap.weightTon != null && cap.weightTon > 0) {
    n = Math.max(n, Math.ceil(req.weightTon / cap.weightTon));
  }
  if (req.volumeM3 > 0 && cap.deckVolM3 != null && cap.deckVolM3 > 0) {
    n = Math.max(n, Math.ceil(req.volumeM3 / cap.deckVolM3));
  }
  return Math.max(1, n);
}

/**
 * Length-gate eligibility check (per-piece hard gate). Returns false only when BOTH
 * the cargo piece length AND the truck deck length are known AND the piece is too long.
 * Returns true (eligible) when either dimension is unknown — conservative fail-open so we
 * never exclude a truck just because it lacks declared bak dims (the carrier can confirm).
 */
export function passesLengthGate(req: LoadRequirements, cap: TruckCapacity): boolean {
  if (req.maxPieceLengthM <= 0) return true;  // no length constraint from this cargo
  if (cap.deckLengthM == null) return true;   // truck deck length unknown → include
  return cap.deckLengthM >= req.maxPieceLengthM;
}

/**
 * AI-suggested truck count for the /kirim cargo step (K2, DECISIONS rev 36).
 * Uses class-typical capacity approximations — before the real truck specs from
 * matched carriers are known. The customer can always override.
 */
export function suggestedTrucksNeeded(req: LoadRequirements, cls: TruckClassKey): number {
  let n = 1;
  const typTon = TYPICAL_MAXTON[cls];
  if (typTon != null && req.weightTon > 0) {
    n = Math.max(n, Math.ceil(req.weightTon / typTon));
  }
  const typVol = TYPICAL_DECK_VOL_M3[cls];
  if (typVol != null && req.volumeM3 > 0) {
    n = Math.max(n, Math.ceil(req.volumeM3 / typVol));
  }
  return Math.max(1, n);
}
