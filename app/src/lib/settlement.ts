/**
 * Settlement (M6) — pure domain logic (DB-free, unit-tested).
 *
 * Money flow is Invoice → Payout (DATA-MODEL §2). Commission is 8% of the all-in
 * (current contract). The two invariants this milestone exists to guarantee:
 *   #3 verified webhooks — Invoice.customer_paid is set ONLY from a signature-
 *      verified Stripe webhook (enforced in settlement-repo, never client-side);
 *   #4 disbursement ordering — a Payout is `paid` only after Invoice.customer_paid
 *      (the not-lending guarantee; Slice B).
 *
 * Escrow vs principal (DECISIONS 1.6) is OPEN: this module models neutral amounts
 * and states only. Automated disbursement + the held-balance structure are gated
 * in Slice B. No tax/e-faktur here (compliance §4 is OPEN) — Invoice is an internal
 * settlement record, not a fiscal document.
 */
import type { InvoiceState, PayoutState, OrderState } from '@lintas/types';

export interface SettlementAmounts {
  amount: bigint; // all-in (what the customer pays)
  commission: bigint; // platform commission (8%)
  carrierPayout: bigint; // amount − commission (what the carrier receives)
}

/** Split an all-in amount (integer rupiah) into commission + carrier payout. */
export function settlementAmounts(allInRupiah: bigint): SettlementAmounts {
  const amount = allInRupiah;
  // Exact integer math (review #5): 8% (COMMISSION_RATE) via BigInt, floored — the
  // carrier gets the remainder. Avoids the float drift of Number(amount) * 0.08.
  const commission = (amount * 8n) / 100n;
  return { amount, commission, carrierPayout: amount - commission };
}

/* ---------- Invoice state machine ---------- */
export type InvoiceAction = 'pay' | 'void';
export function invoiceNext(from: InvoiceState, action: InvoiceAction): InvoiceState | null {
  if (from === 'issued' && action === 'pay') return 'customer_paid';
  if (from === 'issued' && action === 'void') return 'void';
  return null;
}

/* ---------- Payout state machine (Slice B) ---------- */
export type PayoutAction = 'hold' | 'pay' | 'resolve';
export function payoutNext(from: PayoutState, action: PayoutAction): PayoutState | null {
  if (from === 'pending' && action === 'hold') return 'held'; // dispute opened
  if (from === 'pending' && action === 'pay') return 'paid'; // disbursed (gated on customer_paid)
  if (from === 'held' && action === 'resolve') return 'paid'; // dispute resolved (adjust amount = future)
  return null;
}

/* ---------- shared UI labels (pure; imported by client components, review #9) ---------- */

const INVOICE_STATE_LABEL: Record<string, string> = {
  issued: 'Awaiting payment',
  customer_paid: 'Paid',
  void: 'Cancelled',
};
export function invoiceStateLabel(state: string): string {
  return INVOICE_STATE_LABEL[state] ?? state;
}

const PAYOUT_STATE_LABEL: Record<string, string> = {
  pending: 'Awaiting payout',
  held: 'Held for dispute',
  paid: 'Paid out',
};
export function payoutStateLabel(state: string): string {
  return PAYOUT_STATE_LABEL[state] ?? state;
}

/* ---------- settlement phase: money-IN (settled) vs fully-closed (payout paid) ---------- */

/**
 * `Order.state = settled` means only that the CUSTOMER paid (money in); the carrier
 * payout may still be pending/held (money out). Reading `settled` as "fully done" conflates
 * the two (DECISIONS §2). This is the distinct signal that disentangles them:
 *   open          — not yet customer-paid (order isn't `settled`).
 *   customer_paid — customer paid, but the carrier payout isn't disbursed yet.
 *   closed        — customer paid AND the carrier payout is paid → the load is fully closed out.
 * Derived, not stored — no new order state, no migration; callers read this instead of
 * `order.state === 'settled'` when they mean "fully closed".
 */
export type SettlementPhase = 'open' | 'customer_paid' | 'closed';

export function settlementPhase(orderState: OrderState | string, payoutState: PayoutState | string | null): SettlementPhase {
  if (orderState !== 'settled') return 'open';
  return payoutState === 'paid' ? 'closed' : 'customer_paid';
}

/** True iff the load is fully closed out — customer paid AND carrier paid out. The named
 *  predicate reporting/ops reads instead of `order.state === 'settled'` (money in only). */
export function isFullyClosed(orderState: OrderState | string, payoutState: PayoutState | string | null): boolean {
  return settlementPhase(orderState, payoutState) === 'closed';
}
