import { prisma } from '@/lib/db';
import { genId } from '@/lib/ids';
import { isUniqueViolation } from '@/lib/prisma-errors';
import { stripe } from '@/vendors';
import { logger } from '@/lib/log';

const slog = logger('settlement');
import { settlementAmounts, invoiceNext, payoutNext, settlementPhase, isFullyClosed, type SettlementPhase } from '@/lib/settlement';
import { onDisputeOpened, onDisputeResolved } from '@/lib/lifecycle-events';
import { safePostSystemMessage } from '@/lib/system-channel-repo';
import { noticeCustomerPaid, noticePayoutPaid } from '@/lib/system-notify';
import type { StripePaymentWebhook } from '@/vendors';
import type { Order } from '@/generated/prisma';

/**
 * Settlement (M6) — invoice issuance + Stripe collect + verified webhook (slice A)
 * and payout (slice B, gated).
 *
 * Invariant #3: `Invoice.customer_paid` is set ONLY here, from a webhook whose
 * Stripe signature, paid event type, and amount are validated, never from a
 * client callback and never on an underpayment. Invariant #4: a Payout is `paid` only
 * after `customer_paid`, and the disbursement is CLAIMED before the external money
 * movement so it can fire at most once. Escrow vs principal (1.6) is OPEN —
 * automated disbursement stays gated; disburse is a manual ops action.
 */

export type SettleError =
  | 'order_not_found' | 'order_not_delivered' | 'no_amount' | 'invoice_not_found' | 'bad_signature';

/* ---------------------------------------------------------- invoice issuance */

/** Idempotent: issue the settlement Invoice for a delivered order (one per order).
 *  `order` may be passed by a caller that already loaded it, to skip a re-fetch (#7). */
export async function ensureInvoiceForOrder(orderId: string, order?: Order): Promise<{ ok: true; invoiceId: string } | { ok: false; error: SettleError }> {
  const existing = await prisma.invoice.findFirst({ where: { orderId }, select: { id: true } });
  if (existing) return { ok: true, invoiceId: existing.id };
  const o = order ?? (await prisma.order.findUnique({ where: { id: orderId } }));
  if (!o) return { ok: false, error: 'order_not_found' };
  if (o.state !== 'delivered' && o.state !== 'settled') return { ok: false, error: 'order_not_delivered' };
  if (o.allInPrice == null) return { ok: false, error: 'no_amount' };
  const { amount, commission, carrierPayout } = settlementAmounts(o.allInPrice);
  try {
    const id = genId('invoice');
    await prisma.invoice.create({ data: { id, orderId, customerId: o.customerId, amount, commissionAmount: commission, carrierPayoutAmount: carrierPayout, state: 'issued' } });
    return { ok: true, invoiceId: id };
  } catch (e) {
    if (isUniqueViolation(e)) {
      const inv = await prisma.invoice.findFirst({ where: { orderId }, select: { id: true } });
      if (inv) return { ok: true, invoiceId: inv.id };
    }
    throw e;
  }
}

/** Worker sweep: issue invoices for delivered orders that don't have one yet.
 *  Bounded — delivered orders move to `settled` on payment, so the set is the
 *  unpaid-delivered backlog, not all-time history. */
export async function sweepDeliveredForInvoicing(): Promise<{ issued: number }> {
  // Bounded by the unpaid-delivered backlog (delivered → settled on payment).
  const delivered = await prisma.order.findMany({ where: { state: 'delivered' }, select: { id: true } });
  let issued = 0;
  for (const { id } of delivered) {
    // Per-item guard: one poison order (a non-unique DB error that `ensureInvoiceForOrder`
    // rethrows) must not abort the whole pass and strand the rest of the backlog.
    try {
      const r = await ensureInvoiceForOrder(id); // idempotent (findFirst skips existing)
      if (r.ok) issued++;
      else slog.error({ orderId: id, error: r.error }, 'invoice sweep failed for order');
    } catch (e) {
      slog.error({ err: e, orderId: id }, 'invoice sweep threw for order');
    }
  }
  return { issued };
}

/* ---------------------------------------------------------- collect */

export interface CollectInfo {
  invoiceId: string;
  paymentRef: string | null;
}

/**
 * Create (or reuse) a Stripe collect charge. Idempotent: once a charge exists
 * for the invoice its payment reference is reused, so repeat taps / reloads
 * don't mint duplicate payment intents (#3).
 */
export async function createCollectCharge(invoiceId: string, method: 'payment_intent' | 'checkout' = 'payment_intent'): Promise<{ ok: true; data: CollectInfo } | { ok: false; error: SettleError }> {
  const inv = await prisma.invoice.findUnique({ where: { id: invoiceId } });
  if (!inv) return { ok: false, error: 'invoice_not_found' };
  if (inv.state !== 'issued') return { ok: true, data: { invoiceId, paymentRef: inv.collectPaymentRef } };
  if (inv.paymentProviderRef && inv.collectPaymentRef) return { ok: true, data: { invoiceId, paymentRef: inv.collectPaymentRef } }; // reuse open charge
  const charge = await stripe.createCharge({ orderId: inv.orderId, amountRupiah: inv.amount, method }, inv.id);
  await prisma.invoice.update({ where: { id: invoiceId }, data: { paymentProviderRef: charge.chargeRef, collectPaymentRef: charge.paymentRef ?? null } });
  return { ok: true, data: { invoiceId, paymentRef: charge.paymentRef ?? null } };
}

/* ---------------------------------------------------------- verified webhook (#3) */

/**
 * Apply a Stripe payment webhook. Verifies the Stripe-Signature over the raw body,
 * requires a paid Stripe event, and requires the paid amount to match the invoice
 * before Invoice issued → customer_paid and Order delivered → settled atomically +
 * idempotently. Never call from a client callback.
 */
export async function applyPaymentWebhook(hook: StripePaymentWebhook): Promise<{ ok: true; applied: boolean } | { ok: false; error: SettleError }> {
  if (!stripe.verifyWebhookSignature(hook)) return { ok: false, error: 'bad_signature' };
  const event = stripe.parsePaymentEvent(hook);
  if (!event || !event.paid) return { ok: true, applied: false };
  const invoice = await prisma.invoice.findFirst({ where: { orderId: event.orderId }, select: { id: true, orderId: true, amount: true } });
  if (!invoice) return { ok: false, error: 'invoice_not_found' };

  if (event.amountRupiah !== invoice.amount) {
    // Verified but wrong amount (partial / stale charge): never settle the full
    // invoice. Acknowledge (no Stripe retry storm) but leave it for ops (#2).
    slog.error({ orderId: event.orderId, paid: event.amountRupiah.toString(), invoiceAmount: invoice.amount.toString() }, 'webhook amount mismatch — not settling');
    return { ok: true, applied: false };
  }

  const paidState = invoiceNext('issued', 'pay'); // 'customer_paid' (state machine, #8)
  if (!paidState) return { ok: false, error: 'bad_signature' }; // unreachable; satisfies the type
  const applied = await prisma.$transaction(async (tx) => {
    const inv = await tx.invoice.updateMany({ where: { id: invoice.id, state: 'issued' }, data: { state: paidState, paidAt: new Date() } });
    if (inv.count !== 1) return false; // already paid / not issued → idempotent no-op
    const ord = await tx.order.updateMany({ where: { id: invoice.orderId, state: 'delivered' }, data: { state: 'settled' } });
    if (ord.count !== 1) {
      // The invoice just flipped to customer_paid (the money truth) but the order wasn't in
      // `delivered` to settle — unexpected (the webhook arrives post-delivery; M9 flips the order
      // to delivered only once ALL N ship). Log for ops; the payout still fires off the paid invoice.
      slog.error({ orderId: invoice.orderId }, 'webhook: invoice paid but order was not in delivered to settle');
    }
    return true;
  });
  if (applied) {
    // Money is in → make the carrier payout exist now (#6: event-driven, not via a
    // growing sweep). Resilient: a failure here is caught by the backstop sweep.
    try { await ensurePayoutForInvoice(invoice.id); }
    catch (e) { slog.error({ err: e, orderId: invoice.orderId }, 'webhook ensurePayout failed'); }
    // Lintas channel: tell the carrier the customer paid (non-fatal, name-only — no amount/split here).
    try {
      const ord = await prisma.order.findUnique({ where: { id: invoice.orderId }, select: { chosenCarrierId: true, originKota: true, destKota: true } });
      if (ord?.chosenCarrierId) {
        const n = noticeCustomerPaid(invoice.orderId, ord.originKota, ord.destKota);
        await safePostSystemMessage(ord.chosenCarrierId, n.body, n.dedupKey);
      }
    } catch (e) { slog.error({ err: e, orderId: invoice.orderId }, 'customer-paid notify failed (non-fatal)'); }
  }
  return { ok: true, applied };
}

/* ---------------------------------------------------------- reads */

export interface SettlementView {
  invoiceState: string;
  amount: string;
  paymentRef: string | null;
}

/** Settlement summary for an order (issues the invoice on demand; idempotent). */
export async function getSettlementForOrder(orderId: string, order?: Order): Promise<SettlementView | null> {
  const r = await ensureInvoiceForOrder(orderId, order);
  if (!r.ok) return null;
  const inv = await prisma.invoice.findUnique({ where: { id: r.invoiceId } });
  if (!inv) return null;
  return { invoiceState: inv.state, amount: inv.amount.toString(), paymentRef: inv.collectPaymentRef };
}

export interface OrderSettlementStatus {
  orderState: string;
  invoiceState: string | null; // null = no invoice yet
  payoutState: string | null; // null = no payout yet
  phase: SettlementPhase;
  fullyClosed: boolean; // money IN and money OUT — distinct from order.state === 'settled' (money in only)
}

/**
 * Order-level settlement status — the reusable "fully closed out" read (Wave 5). Joins the
 * order, its invoice, and its payout into ONE phase signal so reporting/ops reads this
 * instead of `order.state === 'settled'` (which means only that the CUSTOMER paid; the carrier
 * payout may still be pending/held). Pure read, no mutation. Returns null if the order is gone.
 */
export async function getOrderSettlementStatus(orderId: string): Promise<OrderSettlementStatus | null> {
  // order + invoice are independent (both keyed on orderId) → one round-trip; payout needs invoice.id.
  const [order, invoice] = await Promise.all([
    prisma.order.findUnique({ where: { id: orderId }, select: { state: true } }),
    prisma.invoice.findFirst({ where: { orderId }, select: { id: true, state: true } }),
  ]);
  if (!order) return null;
  const payout = invoice ? await prisma.payout.findFirst({ where: { invoiceId: invoice.id }, select: { state: true } }) : null;
  const payoutState = payout?.state ?? null;
  return {
    orderState: order.state, invoiceState: invoice?.state ?? null, payoutState,
    phase: settlementPhase(order.state, payoutState), fullyClosed: isFullyClosed(order.state, payoutState),
  };
}

/* ===================== Slice B — payout (money out, gated) ===================== */

export type PayoutError = 'invoice_not_found' | 'not_customer_paid' | 'no_carrier' | 'no_bank' | 'payout_not_found' | 'bad_state' | 'multi_carrier';

/** Idempotent: create the Payout (pending) for a customer_paid invoice (one per invoice). */
export async function ensurePayoutForInvoice(invoiceId: string): Promise<{ ok: true; payoutId: string } | { ok: false; error: PayoutError }> {
  const existing = await prisma.payout.findFirst({ where: { invoiceId }, select: { id: true } });
  if (existing) return { ok: true, payoutId: existing.id };
  const inv = await prisma.invoice.findUnique({ where: { id: invoiceId } });
  if (!inv) return { ok: false, error: 'invoice_not_found' };
  if (inv.state !== 'customer_paid') return { ok: false, error: 'not_customer_paid' }; // money in first (#4)
  // M9 is single-carrier (DECISIONS 1.5): all N shipments of an order share ONE carrier, so one
  // payout is correct. Assert it rather than trusting an arbitrary shipment — if cross-carrier
  // split ever lands, this must split the payout per carrier, so fail loud (no payout, logged)
  // instead of silently paying the whole amount to whichever shipment sorted first.
  const carrierIds = [...new Set((await prisma.shipment.findMany({ where: { orderId: inv.orderId }, select: { carrierId: true } })).map((s) => s.carrierId))];
  if (carrierIds.length === 0) return { ok: false, error: 'no_carrier' };
  if (carrierIds.length > 1) {
    slog.error({ orderId: inv.orderId, carrierIds }, 'payout: order spans multiple carriers — single-carrier invariant violated, not paying');
    return { ok: false, error: 'multi_carrier' };
  }
  const carrierId = carrierIds[0]!;
  try {
    const id = genId('payout');
    await prisma.payout.create({ data: { id, invoiceId, carrierId, amount: inv.carrierPayoutAmount, state: 'pending' } });
    return { ok: true, payoutId: id };
  } catch (e) {
    if (isUniqueViolation(e)) {
      const p = await prisma.payout.findFirst({ where: { invoiceId }, select: { id: true } });
      if (p) return { ok: true, payoutId: p.id };
    }
    throw e;
  }
}

/** Worker sweep (backstop): create payouts for RECENTLY customer_paid invoices that
 *  lack one. Bounded to a recent window so this terminal-state set can't grow
 *  unbounded — the normal path creates payouts event-driven in applyPaymentWebhook (#6). */
export async function sweepPaidForPayout(): Promise<{ created: number }> {
  const since = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000); // last 2 days
  const paid = await prisma.invoice.findMany({ where: { state: 'customer_paid', paidAt: { gte: since } }, select: { id: true } });
  let created = 0;
  for (const { id } of paid) {
    // Per-item guard: one poison invoice (a rethrown DB error) must not abort the whole pass.
    try {
      const r = await ensurePayoutForInvoice(id); // idempotent (findFirst skips existing)
      if (r.ok) created++;
      else slog.error({ invoiceId: id, error: r.error }, 'payout sweep failed for invoice');
    } catch (e) {
      slog.error({ err: e, invoiceId: id }, 'payout sweep threw for invoice');
    }
  }
  return { created };
}

/**
 * Disburse a payout (manual/gated seam). INVARIANT #4: requires Invoice.customer_paid.
 * The payout is CLAIMED (atomic compare-and-set fromState→paid) BEFORE the external
 * `stripe.disburse` call, so under concurrency the money moves at most once (#1);
 * on a disburse failure the claim is reverted so it can be retried. Refuses to pay a
 * carrier with no bank on file (#4). Automated/auto-firing disbursement stays gated
 * on OPEN 1.6 — this is an explicit ops action.
 */
async function disburseFrom(payoutId: string, fromState: 'pending' | 'held'): Promise<{ ok: true } | { ok: false; error: PayoutError }> {
  const payout = await prisma.payout.findUnique({ where: { id: payoutId } });
  if (!payout) return { ok: false, error: 'payout_not_found' };
  if (payout.state === 'paid') return { ok: true }; // idempotent
  if (payout.state !== fromState) return { ok: false, error: 'bad_state' };
  const inv = await prisma.invoice.findUnique({ where: { id: payout.invoiceId }, select: { state: true } });
  if (!inv || inv.state !== 'customer_paid') return { ok: false, error: 'not_customer_paid' }; // #4 gate
  const carrier = await prisma.carrier.findUnique({ where: { id: payout.carrierId }, select: { payoutBankName: true, payoutBankAcctNo: true, payoutBankAcctName: true } });
  if (!carrier?.payoutBankName || !carrier.payoutBankAcctNo) return { ok: false, error: 'no_bank' }; // never disburse to nowhere (#4)
  const to = payoutNext(fromState, fromState === 'held' ? 'resolve' : 'pay'); // 'paid'
  if (!to) return { ok: false, error: 'bad_state' };

  // CLAIM before the external money movement (#1): the conditional update is the
  // concurrency guard — only one caller flips fromState→paid and reaches disburse().
  const claim = await prisma.payout.updateMany({ where: { id: payoutId, state: fromState }, data: { state: to } });
  if (claim.count !== 1) {
    const after = await prisma.payout.findUnique({ where: { id: payoutId }, select: { state: true } });
    return after?.state === 'paid' ? { ok: true } : { ok: false, error: 'bad_state' };
  }
  try {
    const disb = await stripe.disburse(
      { payoutId: payout.id, amountRupiah: payout.amount, bank: carrier.payoutBankName, acctNo: carrier.payoutBankAcctNo, acctName: carrier.payoutBankAcctName ?? '' },
      payout.id,
    );
    await prisma.payout.update({ where: { id: payoutId }, data: { disbursementRef: disb.disbursementRef, paidAt: new Date() } });
    // Lintas channel: the carrier's OWN payout figure landed (non-fatal, name-only, NO commission/gross split).
    try {
      const inv2 = await prisma.invoice.findUnique({ where: { id: payout.invoiceId }, select: { orderId: true } });
      const ord = inv2 ? await prisma.order.findUnique({ where: { id: inv2.orderId }, select: { originKota: true, destKota: true } }) : null;
      const n = noticePayoutPaid(inv2?.orderId ?? payout.invoiceId, ord?.originKota ?? null, ord?.destKota ?? null, payout.amount);
      await safePostSystemMessage(payout.carrierId, n.body, n.dedupKey);
    } catch (e) { slog.error({ err: e, payoutId }, 'payout-paid notify failed (non-fatal)'); }
    // A held→paid disburse IS a dispute resolved in the carrier's favour (M7). Emit
    // only on this real resolution path (not a normal pending→paid disburse), and
    // only after the money actually moved. Non-fatal.
    if (fromState === 'held') await onDisputeResolved(payoutId);
    return { ok: true };
  } catch (e) {
    // Claimed but not disbursed (no money moved) → revert so a retry can run.
    await prisma.payout.updateMany({ where: { id: payoutId, state: to, disbursementRef: null }, data: { state: fromState } });
    throw e;
  }
}

/** Disburse a pending payout (gated on customer_paid, #4). */
export const disbursePayout = (payoutId: string) => disburseFrom(payoutId, 'pending');
/** Resolve a dispute in the carrier's favour and disburse (held → paid, gated). */
export const resolvePayout = (payoutId: string) => disburseFrom(payoutId, 'held');

/** Open a dispute on a payout (pending → held); disbursement is blocked until resolved. */
export async function holdPayout(payoutId: string): Promise<{ ok: true } | { ok: false; error: PayoutError }> {
  const r = await prisma.payout.updateMany({ where: { id: payoutId, state: 'pending' }, data: { state: 'held' } });
  if (r.count === 1) {
    // Real pending→held transition (not an idempotent re-hold) → dispute domain event (M7). Non-fatal.
    await onDisputeOpened(payoutId);
    return { ok: true };
  }
  const p = await prisma.payout.findUnique({ where: { id: payoutId }, select: { state: true } });
  if (!p) return { ok: false, error: 'payout_not_found' };
  return p.state === 'held' ? { ok: true } : { ok: false, error: 'bad_state' };
}

/* ---------- payout reads ---------- */

export interface CarrierPayout {
  payoutId: string;
  state: string;
  amount: string;
  originKota: string | null;
  destKota: string | null;
}

/** A carrier's payouts (read-only, for the dispatch dashboard). The money-in-vs-out
 *  distinction is the payout `state` itself (a payout exists only post customer_paid, #4),
 *  so no separate phase is carried here — the order-level `getOrderSettlementStatus` is the
 *  reusable "fully closed" read for reporting. */
export async function listPayoutsForCarrier(carrierId: string): Promise<CarrierPayout[]> {
  const payouts = await prisma.payout.findMany({ where: { carrierId } });
  if (payouts.length === 0) return [];
  const invoices = await prisma.invoice.findMany({ where: { id: { in: payouts.map((p) => p.invoiceId) } } });
  const invById = new Map(invoices.map((i) => [i.id, i]));
  const orders = await prisma.order.findMany({ where: { id: { in: [...new Set(invoices.map((i) => i.orderId))] } }, select: { id: true, originKota: true, destKota: true } });
  const ordById = new Map(orders.map((o) => [o.id, o]));
  return payouts.map((p) => {
    const ord = ordById.get(invById.get(p.invoiceId)?.orderId ?? '');
    return { payoutId: p.id, state: p.state, amount: p.amount.toString(), originKota: ord?.originKota ?? null, destKota: ord?.destKota ?? null };
  });
}

export interface OpsPayout {
  payoutId: string;
  state: string;
  amount: string;
  carrierName: string;
  carrierScore: number | null; // reliability % (M7) — context for adjudicating a dispute hold/resolve
  bank: string | null;
  acctNo: string | null;
  originKota: string | null;
  destKota: string | null;
}

/** Pending/held payouts for ops. Payouts are created event-driven (webhook) + a
 *  bounded backstop sweep, so this is a pure read — no sweep on the render path (#6). */
export async function listPayablePayoutsForOps(): Promise<OpsPayout[]> {
  const payouts = await prisma.payout.findMany({ where: { state: { in: ['pending', 'held'] } } });
  if (payouts.length === 0) return [];
  const [carriers, invoices] = await Promise.all([
    prisma.carrier.findMany({ where: { id: { in: [...new Set(payouts.map((p) => p.carrierId))] } }, select: { id: true, companyName: true, reputationScore: true, payoutBankName: true, payoutBankAcctNo: true } }),
    prisma.invoice.findMany({ where: { id: { in: payouts.map((p) => p.invoiceId) } }, select: { id: true, orderId: true } }),
  ]);
  const carrierById = new Map(carriers.map((c) => [c.id, c]));
  const invById = new Map(invoices.map((i) => [i.id, i]));
  const orders = await prisma.order.findMany({ where: { id: { in: [...new Set(invoices.map((i) => i.orderId))] } }, select: { id: true, originKota: true, destKota: true } });
  const ordById = new Map(orders.map((o) => [o.id, o]));
  return payouts.map((p) => {
    const c = carrierById.get(p.carrierId);
    const ord = ordById.get(invById.get(p.invoiceId)?.orderId ?? '');
    return {
      payoutId: p.id, state: p.state, amount: p.amount.toString(),
      carrierName: c?.companyName ?? '—', carrierScore: c?.reputationScore ?? null,
      bank: c?.payoutBankName ?? null, acctNo: c?.payoutBankAcctNo ?? null,
      originKota: ord?.originKota ?? null, destKota: ord?.destKota ?? null,
    };
  });
}
