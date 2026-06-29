import { describe, it, expect } from 'vitest';
import {
  offerNext, isOfferTerminal, truckNext, orderNext, canCarrierToggleReadiness,
  selectNextCarrier, validateAssignments, assertDriverAssignable, countdownExpiry, COUNTDOWN_SECONDS,
  type CarrierCandidate,
} from './offer';

describe('offer transitions', () => {
  it('pending → exactly the four legal terminals', () => {
    expect(offerNext('pending', 'accept')).toBe('accepted');
    expect(offerNext('pending', 'decline')).toBe('declined');
    expect(offerNext('pending', 'timeout')).toBe('timed_out');
    expect(offerNext('pending', 'supersede')).toBe('superseded');
  });
  it('terminal offers cannot transition again (no accepted→declined etc.)', () => {
    expect(offerNext('accepted', 'decline')).toBeNull();
    expect(offerNext('timed_out', 'accept')).toBeNull();
    expect(offerNext('declined', 'timeout')).toBeNull();
  });
  it('isOfferTerminal is true for everything except pending', () => {
    expect(isOfferTerminal('pending')).toBe(false);
    for (const s of ['accepted', 'declined', 'timed_out', 'superseded'] as const) {
      expect(isOfferTerminal(s)).toBe(true);
    }
  });
});

describe('truck transitions (event-driven readiness #5)', () => {
  it('available →soft_lock→ pending →assign→ on_job', () => {
    expect(truckNext('available', 'soft_lock')).toBe('pending');
    expect(truckNext('pending', 'assign')).toBe('on_job');
  });
  it('pending →release→ available (decline/timeout frees the truck)', () => {
    expect(truckNext('pending', 'release')).toBe('available');
  });
  it('on_job NEVER releases to available in the hinge (that is M5 delivery-confirmed)', () => {
    expect(truckNext('on_job', 'release')).toBeNull();
    expect(truckNext('on_job', 'assign')).toBeNull();
  });
  it('available cannot be released (only pending can)', () => {
    expect(truckNext('available', 'release')).toBeNull();
  });
});

describe('carrier readiness edges (Phase READINESS, D4)', () => {
  it('offline →go_available→ available (the single "Siap jalan" writer, fixes the P0)', () => {
    expect(truckNext('offline', 'go_available')).toBe('available');
  });
  it('available →go_offline→ offline (carrier rests a truck)', () => {
    expect(truckNext('available', 'go_offline')).toBe('offline');
  });
  it('readiness edges never touch a soft-locked / on-job truck (#5 / 3.3)', () => {
    expect(truckNext('pending', 'go_available')).toBeNull();
    expect(truckNext('pending', 'go_offline')).toBeNull();
    expect(truckNext('on_job', 'go_available')).toBeNull();
    expect(truckNext('on_job', 'go_offline')).toBeNull();
    // and the readiness edges don't create new ways out of available/offline
    expect(truckNext('offline', 'go_offline')).toBeNull();
    expect(truckNext('available', 'go_available')).toBeNull();
  });
  it('canCarrierToggleReadiness: only available ↔ offline are carrier-controllable', () => {
    expect(canCarrierToggleReadiness('available')).toBe(true);
    expect(canCarrierToggleReadiness('offline')).toBe(true);
    expect(canCarrierToggleReadiness('pending')).toBe(false);
    expect(canCarrierToggleReadiness('on_job')).toBe(false);
  });
});

describe('order transitions (hinge subset)', () => {
  it('sourcing →start→ awaiting_acceptance →accept→ dispatched', () => {
    expect(orderNext('sourcing', 'start')).toBe('awaiting_acceptance');
    expect(orderNext('awaiting_acceptance', 'accept')).toBe('dispatched');
  });
  it('cancel works from sourcing or awaiting_acceptance', () => {
    expect(orderNext('sourcing', 'cancel')).toBe('cancelled');
    expect(orderNext('awaiting_acceptance', 'cancel')).toBe('cancelled');
  });
  it('cannot accept a dispatched order or start a non-sourcing one', () => {
    expect(orderNext('dispatched', 'accept')).toBeNull();
    expect(orderNext('dispatched', 'start')).toBeNull();
  });
});

describe('cascade: selectNextCarrier', () => {
  const cand = (carrierId: string, over: Partial<CarrierCandidate> = {}): CarrierCandidate => ({
    carrierId, verified: true, ...over,
  });
  it('returns the first untried, verified candidate', () => {
    const next = selectNextCarrier(['c0'], [cand('c0'), cand('c1'), cand('c2')]);
    expect(next?.carrierId).toBe('c1');
  });
  it('skips tried carriers', () => {
    const next = selectNextCarrier(['c0', 'c1'], [cand('c0'), cand('c1'), cand('c2')]);
    expect(next?.carrierId).toBe('c2');
  });
  it('skips an unverified candidate (live #6/#7 enforcement)', () => {
    const next = selectNextCarrier([], [cand('c1', { verified: false }), cand('c2')]);
    expect(next?.carrierId).toBe('c2');
  });
  it('returns null when the cascade is exhausted', () => {
    expect(selectNextCarrier(['c0'], [cand('c0')])).toBeNull();
  });
});

describe('multi-truck assignment validation (M9)', () => {
  it('accepts one distinct driver per held truck', () => {
    expect(validateAssignments([{ truckId: 't1', driverId: 'd1' }, { truckId: 't2', driverId: 'd2' }], ['t1', 't2'])).toBeNull();
  });
  it('accepts the single-truck (N=1) case', () => {
    expect(validateAssignments([{ truckId: 't1', driverId: 'd1' }], ['t1'])).toBeNull();
  });
  it('rejects a count mismatch (missing a truck)', () => {
    expect(validateAssignments([{ truckId: 't1', driverId: 'd1' }], ['t1', 't2'])).toBe('assignment_mismatch');
  });
  it('rejects a truck not held by the offer', () => {
    expect(validateAssignments([{ truckId: 't1', driverId: 'd1' }, { truckId: 'tX', driverId: 'd2' }], ['t1', 't2'])).toBe('assignment_mismatch');
  });
  it('rejects a duplicate truck in the assignments', () => {
    expect(validateAssignments([{ truckId: 't1', driverId: 'd1' }, { truckId: 't1', driverId: 'd2' }], ['t1', 't2'])).toBe('assignment_mismatch');
  });
  it('rejects an empty driver', () => {
    expect(validateAssignments([{ truckId: 't1', driverId: '' }], ['t1'])).toBe('assignment_mismatch');
  });
  it('rejects the same driver on two trucks of one order', () => {
    expect(validateAssignments([{ truckId: 't1', driverId: 'd1' }, { truckId: 't2', driverId: 'd1' }], ['t1', 't2'])).toBe('duplicate_driver');
  });
});

describe('driver assignment validation', () => {
  const offer = { carrierId: 'car_1' };
  it('accepts a verified driver of the same carrier', () => {
    expect(() => assertDriverAssignable({ carrierId: 'car_1', verificationStatus: 'verified' }, offer)).not.toThrow();
  });
  it('rejects a driver from another carrier', () => {
    expect(() => assertDriverAssignable({ carrierId: 'car_2', verificationStatus: 'verified' }, offer)).toThrow('driver_wrong_carrier');
  });
  it('rejects an unverified driver', () => {
    expect(() => assertDriverAssignable({ carrierId: 'car_1', verificationStatus: 'pending' }, offer)).toThrow('driver_not_verified');
  });
  it('rejects a missing driver', () => {
    expect(() => assertDriverAssignable(null, offer)).toThrow('driver_not_found');
  });
});

describe('countdown', () => {
  it('is 30 minutes', () => {
    expect(COUNTDOWN_SECONDS).toBe(1800);
  });
  it('countdownExpiry adds COUNTDOWN_SECONDS to the start', () => {
    const start = new Date('2026-06-01T00:00:00Z');
    expect(countdownExpiry(start).toISOString()).toBe('2026-06-01T00:30:00.000Z');
  });
});
