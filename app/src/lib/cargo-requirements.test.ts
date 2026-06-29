import { describe, it, expect } from 'vitest';
import {
  PACKING_FACTOR,
  loadRequirements,
  truckCapacity,
  trucksNeededFor,
  passesLengthGate,
  suggestedTrucksNeeded,
} from './cargo-requirements';
import type { CargoItemsPayload } from './customer-repo';

// ── loadRequirements ──────────────────────────────────────────────────────────

describe('loadRequirements', () => {
  it('returns zeros for null payload', () => {
    const r = loadRequirements(null);
    expect(r).toEqual({ weightTon: 0, volumeM3: 0, maxPieceLengthM: 0 });
  });

  it('berat mode: extracts weightTon only', () => {
    const r = loadRequirements({ mode: 'berat', measures: { beratTon: 30 } });
    expect(r).toEqual({ weightTon: 30, volumeM3: 0, maxPieceLengthM: 0 });
  });

  it('curah mode: weight + optional volume', () => {
    const r = loadRequirements({ mode: 'curah', measures: { bulkTon: 20, bulkVol: 15 } });
    expect(r.weightTon).toBe(20);
    expect(r.volumeM3).toBe(15);
    expect(r.maxPieceLengthM).toBe(0);
  });

  it('curah mode: weight only when no volume given', () => {
    const r = loadRequirements({ mode: 'curah', measures: { bulkTon: 25 } });
    expect(r.weightTon).toBe(25);
    expect(r.volumeM3).toBe(0);
  });

  it('volume mode: converts litres to m³', () => {
    const r = loadRequirements({ mode: 'volume', measures: { volVal: 5000, volUnit: 'liter', volBerat: 5 } });
    expect(r.volumeM3).toBeCloseTo(5, 5);
    expect(r.weightTon).toBe(5);
  });

  it('volume mode: m³ passes through', () => {
    const r = loadRequirements({ mode: 'volume', measures: { volVal: 20, volUnit: 'm³' } });
    expect(r.volumeM3).toBe(20);
    expect(r.weightTon).toBe(0);
  });

  it('panjang mode: maps panjangM → maxPieceLengthM (already in metres)', () => {
    // Long H-steel beams: 12 m pieces, weight optional
    const r = loadRequirements({ mode: 'panjang', measures: { panjangM: 12, panjangQty: 10, panjangBerat: 8 } });
    expect(r.maxPieceLengthM).toBe(12);
    expect(r.weightTon).toBe(8);
    expect(r.volumeM3).toBe(0);
  });

  it('panjang mode: no weight → weightTon 0', () => {
    const r = loadRequirements({ mode: 'panjang', measures: { panjangM: 6, panjangQty: 5 } });
    expect(r.maxPieceLengthM).toBe(6);
    expect(r.weightTon).toBe(0);
  });

  // unit mode — berat items
  it('unit/berat: accumulates weight, no volume or length', () => {
    // 50 chairs, 8 kg each → 400 kg = 0.4 ton
    const r = loadRequirements({
      mode: 'unit',
      items: [{ jenis: 'Unit', ukur: 'berat', qty: 50, weightKg: 8, p: 0, l: 0, t: 0 }],
    });
    expect(r.weightTon).toBeCloseTo(0.4);
    expect(r.volumeM3).toBe(0);
    expect(r.maxPieceLengthM).toBe(0);
  });

  // unit mode — dimensi items
  it('unit/dimensi: accumulates volume and maxPieceLengthM, skips weight when missing', () => {
    // 10 tables: 200×80×75 cm each → each is 1.2 m³; longest dim = 2 m
    const r = loadRequirements({
      mode: 'unit',
      items: [{ jenis: 'Unit', ukur: 'dimensi', qty: 10, weightKg: 0, p: 200, l: 80, t: 75 }],
    });
    const expectedVolM3 = 10 * 2.0 * 0.8 * 0.75;
    expect(r.volumeM3).toBeCloseTo(expectedVolM3, 5);
    expect(r.maxPieceLengthM).toBeCloseTo(2.0, 5); // p=200cm=2m is the longest dim
    expect(r.weightTon).toBe(0);
  });

  it('unit/dimensi: includes optional weightKg when provided', () => {
    // 5 stone slabs: 150×100×20 cm, 300 kg each → 1.5 ton
    const r = loadRequirements({
      mode: 'unit',
      items: [{ jenis: 'Unit', ukur: 'dimensi', qty: 5, weightKg: 300, p: 150, l: 100, t: 20 }],
    });
    expect(r.weightTon).toBeCloseTo(1.5, 5);
    expect(r.volumeM3).toBeCloseTo(5 * 1.5 * 1.0 * 0.2, 5);
    expect(r.maxPieceLengthM).toBeCloseTo(1.5, 5);
  });

  it('unit/mixed rows: berat + dimensi combined', () => {
    // 2 berat items (no dims) + 1 dimensi item
    const r = loadRequirements({
      mode: 'unit',
      items: [
        { jenis: 'Unit', ukur: 'berat', qty: 10, weightKg: 500, p: 0, l: 0, t: 0 },  // 5 ton, no dims
        { jenis: 'Unit', ukur: 'dimensi', qty: 2, weightKg: 200, p: 300, l: 150, t: 100 }, // 0.4 ton + dims
      ],
    });
    expect(r.weightTon).toBeCloseTo(5 + 0.4, 5);
    expect(r.volumeM3).toBeCloseTo(2 * 3.0 * 1.5 * 1.0, 5);
    expect(r.maxPieceLengthM).toBeCloseTo(3.0, 5); // p=300cm=3m
  });

  it('unit/dimensi: skips items with any zero dim (incomplete)', () => {
    const r = loadRequirements({
      mode: 'unit',
      items: [{ jenis: 'Unit', ukur: 'dimensi', qty: 1, weightKg: 0, p: 200, l: 0, t: 75 }],
    });
    expect(r.volumeM3).toBe(0);
    expect(r.maxPieceLengthM).toBe(0);
  });

  it('unit/dimensi: maxPieceLengthM picks the longest across multiple items', () => {
    // valves: 80×30×30 cm, and long pipes: 600×20×20 cm
    const r = loadRequirements({
      mode: 'unit',
      items: [
        { jenis: 'Unit', ukur: 'dimensi', qty: 10, weightKg: 0, p: 80, l: 30, t: 30 },
        { jenis: 'Unit', ukur: 'dimensi', qty: 5,  weightKg: 0, p: 600, l: 20, t: 20 },
      ],
    });
    expect(r.maxPieceLengthM).toBeCloseTo(6.0, 5); // 600 cm = 6 m
  });
});

// ── truckCapacity ─────────────────────────────────────────────────────────────

describe('truckCapacity', () => {
  it('computes deckVolM3 = bakP × bakL × bakT × PACKING_FACTOR', () => {
    const cap = truckCapacity({ maxTon: 15, bakP: 9.5, bakL: 2.4, bakT: 2.4 });
    expect(cap.weightTon).toBe(15);
    expect(cap.deckVolM3).toBeCloseTo(9.5 * 2.4 * 2.4 * PACKING_FACTOR, 5);
    expect(cap.deckLengthM).toBe(9.5);
  });

  it('deckVolM3 is null when any bak dim is null', () => {
    const cap = truckCapacity({ maxTon: 12, bakP: 9.0, bakL: null, bakT: 2.0 });
    expect(cap.deckVolM3).toBeNull();
    expect(cap.deckLengthM).toBe(9.0);
  });

  it('all nulls (truck without declared bak)', () => {
    const cap = truckCapacity({ maxTon: 20, bakP: null, bakL: null, bakT: null });
    expect(cap.deckVolM3).toBeNull();
    expect(cap.deckLengthM).toBeNull();
    expect(cap.weightTon).toBe(20);
  });
});

// ── trucksNeededFor ───────────────────────────────────────────────────────────

describe('trucksNeededFor', () => {
  const truck15t = truckCapacity({ maxTon: 15, bakP: 9.5, bakL: 2.4, bakT: 2.4 });

  it('1 truck when load fits in one', () => {
    const req = { weightTon: 10, volumeM3: 0, maxPieceLengthM: 0 };
    expect(trucksNeededFor(req, truck15t)).toBe(1);
  });

  it('ceil by weight: 2 trucks for 25 ton on a 15 ton truck', () => {
    const req = { weightTon: 25, volumeM3: 0, maxPieceLengthM: 0 };
    expect(trucksNeededFor(req, truck15t)).toBe(2);
  });

  it('ceil by weight: 3 trucks for 40 ton on a 15 ton truck', () => {
    const req = { weightTon: 40, volumeM3: 0, maxPieceLengthM: 0 };
    expect(trucksNeededFor(req, truck15t)).toBe(3);
  });

  it('ceil by volume: large furniture — volumeM3 governs', () => {
    // 50 m³ furniture on a truck with deckVolM3 ≈ 32 m³ → need 2 trucks
    const req = { weightTon: 2, volumeM3: 50, maxPieceLengthM: 0 };
    expect(trucksNeededFor(req, truck15t)).toBe(Math.ceil(50 / truck15t.deckVolM3!));
  });

  it('takes max of weight and volume N', () => {
    // Very light but bulky: weight needs 1 truck, volume needs 3
    const deckVol = truck15t.deckVolM3!;
    const req = { weightTon: 5, volumeM3: deckVol * 2.5, maxPieceLengthM: 0 };
    expect(trucksNeededFor(req, truck15t)).toBe(3);
  });

  it('falls back to 1 when weight unknown and no volume cap', () => {
    const capNoVol = truckCapacity({ maxTon: 15, bakP: null, bakL: null, bakT: null });
    const req = { weightTon: 0, volumeM3: 50, maxPieceLengthM: 0 };
    expect(trucksNeededFor(req, capNoVol)).toBe(1);
  });

  it('returns 1 when all requirements are 0', () => {
    const req = { weightTon: 0, volumeM3: 0, maxPieceLengthM: 0 };
    expect(trucksNeededFor(req, truck15t)).toBe(1);
  });
});

// ── passesLengthGate ─────────────────────────────────────────────────────────

describe('passesLengthGate', () => {
  it('always passes when no length constraint (maxPieceLengthM = 0)', () => {
    const req = { weightTon: 10, volumeM3: 0, maxPieceLengthM: 0 };
    const capShort = truckCapacity({ maxTon: 10, bakP: 3.0, bakL: 2.0, bakT: 1.5 });
    expect(passesLengthGate(req, capShort)).toBe(true);
  });

  it('passes when piece fits within deck (long steel, trailer_panjang)', () => {
    // 12 m H-steel, 13 m trailer
    const req = { weightTon: 8, volumeM3: 0, maxPieceLengthM: 12 };
    const cap = truckCapacity({ maxTon: 20, bakP: 13.0, bakL: 2.4, bakT: 0.5 });
    expect(passesLengthGate(req, cap)).toBe(true);
  });

  it('FAILS when piece is longer than deck', () => {
    // 12 m H-steel, 9.5 m tronton (too short)
    const req = { weightTon: 8, volumeM3: 0, maxPieceLengthM: 12 };
    const cap = truckCapacity({ maxTon: 15, bakP: 9.5, bakL: 2.4, bakT: 2.4 });
    expect(passesLengthGate(req, cap)).toBe(false);
  });

  it('passes (fail-open) when truck deck length is unknown', () => {
    // We can't exclude a truck without bak dims — the carrier must confirm
    const req = { weightTon: 8, volumeM3: 0, maxPieceLengthM: 12 };
    const capNoBak = truckCapacity({ maxTon: 20, bakP: null, bakL: null, bakT: null });
    expect(passesLengthGate(req, capNoBak)).toBe(true);
  });

  it('exactly equal piece length = deck length → passes', () => {
    const req = { weightTon: 5, volumeM3: 0, maxPieceLengthM: 9.5 };
    const cap = truckCapacity({ maxTon: 15, bakP: 9.5, bakL: 2.4, bakT: 2.4 });
    expect(passesLengthGate(req, cap)).toBe(true);
  });
});

// ── hinge safety: null cargoItems → no-op length gate (pre-Wave-4 orders) ─────
// Regression guard for the W4-M2 fix: offer-repo passes `loadRequirements(order.cargoItems)`
// to the hinge. For orders without cargoItems (pre-Wave 4 or weight/curah/berat/volume loads)
// this must always produce maxPieceLengthM=0 → passesLengthGate returns true → no trucks filtered.

describe('hinge null-cargoItems safety (regression W4-M2)', () => {
  it('null cargoItems → maxPieceLengthM=0 → length gate is a no-op for any truck', () => {
    const reqs = loadRequirements(null);
    expect(reqs.maxPieceLengthM).toBe(0);
    // A truck with a very short deck must still pass (fail-open when no length constraint)
    const shortTruck = truckCapacity({ maxTon: 5, bakP: 2.0, bakL: 1.5, bakT: 1.5 });
    expect(passesLengthGate(reqs, shortTruck)).toBe(true);
  });

  it('berat/curah/volume modes → maxPieceLengthM=0 → length gate is a no-op', () => {
    const fixtures: CargoItemsPayload[] = [
      { mode: 'berat', measures: { beratTon: 30 } },
      { mode: 'curah', measures: { bulkTon: 20, bulkVol: 15 } },
      { mode: 'volume', measures: { volVal: 20, volUnit: 'm³' } },
    ];
    for (const payload of fixtures) {
      const reqs = loadRequirements(payload);
      expect(reqs.maxPieceLengthM).toBe(0);
      const shortTruck = truckCapacity({ maxTon: 10, bakP: 3.0, bakL: 2.0, bakT: 1.5 });
      expect(passesLengthGate(reqs, shortTruck)).toBe(true);
    }
  });
});

// ── suggestedTrucksNeeded ─────────────────────────────────────────────────────

describe('suggestedTrucksNeeded', () => {
  it('returns 1 for a small berat load', () => {
    const req = { weightTon: 5, volumeM3: 0, maxPieceLengthM: 0 };
    expect(suggestedTrucksNeeded(req, 'tronton')).toBe(1);
  });

  it('computes N by weight for a heavy load', () => {
    // 60 ton on tronton (TYPICAL_MAXTON=15) → ceil(60/15)=4
    const req = { weightTon: 60, volumeM3: 0, maxPieceLengthM: 0 };
    expect(suggestedTrucksNeeded(req, 'tronton')).toBe(4);
  });

  it('computes N by volume for bulky light cargo on a tronton', () => {
    // 100 m³ furniture on tronton (TYPICAL_DECK_VOL_M3=32) → ceil(100/32)=4
    const req = { weightTon: 2, volumeM3: 100, maxPieceLengthM: 0 };
    expect(suggestedTrucksNeeded(req, 'tronton')).toBe(Math.ceil(100 / 32));
  });

  it('picks max of weight and volume N', () => {
    // 50 ton (N_weight=ceil(50/15)=4) and 50 m³ (N_vol=ceil(50/32)=2) → 4
    const req = { weightTon: 50, volumeM3: 50, maxPieceLengthM: 0 };
    expect(suggestedTrucksNeeded(req, 'tronton')).toBe(4);
  });

  it('no volume cap for flatbed (null TYPICAL_DECK_VOL_M3) — weight governs', () => {
    // 15 ton on flatbed (TYPICAL_MAXTON=10) → 2 trucks
    const req = { weightTon: 15, volumeM3: 100, maxPieceLengthM: 0 };
    expect(suggestedTrucksNeeded(req, 'flatbed')).toBe(2);
  });

  it('length-only cargo (panjang mode) → returns 1 (length is eligibility only)', () => {
    // 12 m H-steel beam: weight is 0, volume is 0, maxPieceLengthM=12
    const req = { weightTon: 0, volumeM3: 0, maxPieceLengthM: 12 };
    expect(suggestedTrucksNeeded(req, 'trailer_panjang')).toBe(1);
  });

  it('returns 1 when no cargo constraint is known', () => {
    expect(suggestedTrucksNeeded({ weightTon: 0, volumeM3: 0, maxPieceLengthM: 0 }, 'tronton')).toBe(1);
  });
});
