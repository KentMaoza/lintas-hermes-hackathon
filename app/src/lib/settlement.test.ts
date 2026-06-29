import { describe, it, expect } from 'vitest';
import { settlementAmounts, invoiceNext, payoutNext, settlementPhase, isFullyClosed } from './settlement';

describe('settlementAmounts', () => {
  it('splits all-in into 8% commission + carrier payout', () => {
    const r = settlementAmounts(13_000_000n);
    expect(r.amount).toBe(13_000_000n);
    expect(r.commission).toBe(1_040_000n); // 8%
    expect(r.carrierPayout).toBe(11_960_000n); // amount − commission
    expect(r.commission + r.carrierPayout).toBe(r.amount);
  });
  it('rounds the commission to whole rupiah', () => {
    const r = settlementAmounts(12_345_678n);
    expect(r.commission).toBe(BigInt(Math.round(12_345_678 * 0.08))); // 987654
    expect(r.carrierPayout).toBe(r.amount - r.commission);
  });
});

describe('invoice state machine', () => {
  it('issued → customer_paid (pay) / void; terminal after', () => {
    expect(invoiceNext('issued', 'pay')).toBe('customer_paid');
    expect(invoiceNext('issued', 'void')).toBe('void');
    expect(invoiceNext('customer_paid', 'pay')).toBeNull();
    expect(invoiceNext('void', 'pay')).toBeNull();
  });
});

describe('payout state machine', () => {
  it('pending → held/paid; held → paid (resolve); terminal after', () => {
    expect(payoutNext('pending', 'hold')).toBe('held');
    expect(payoutNext('pending', 'pay')).toBe('paid');
    expect(payoutNext('held', 'resolve')).toBe('paid');
    expect(payoutNext('paid', 'pay')).toBeNull();
    expect(payoutNext('held', 'pay')).toBeNull(); // must resolve a dispute, not pay through it
  });
});

describe('settlementPhase / isFullyClosed (money-in vs fully-closed)', () => {
  it('not-settled order is always "open" regardless of payout', () => {
    expect(settlementPhase('delivered', null)).toBe('open');
    expect(settlementPhase('in_transit', 'pending')).toBe('open');
    expect(isFullyClosed('delivered', 'paid')).toBe(false); // order not settled → not closed
  });
  it('settled but payout not paid → customer_paid (money in, not yet out)', () => {
    expect(settlementPhase('settled', null)).toBe('customer_paid');
    expect(settlementPhase('settled', 'pending')).toBe('customer_paid');
    expect(settlementPhase('settled', 'held')).toBe('customer_paid'); // dispute held is still money-in-only
    expect(isFullyClosed('settled', 'pending')).toBe(false);
  });
  it('settled AND payout paid → closed (fully closed out)', () => {
    expect(settlementPhase('settled', 'paid')).toBe('closed');
    expect(isFullyClosed('settled', 'paid')).toBe(true);
  });
});
