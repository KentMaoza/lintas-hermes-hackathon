/**
 * DB-gated integration test for M6 Slice A — invoice + collect + verified webhook.
 * Proves:
 *   - a delivered order gets one invoice with the 8% split; issuance is idempotent
 *   - a non-delivered order is refused
 *   - createCollectCharge returns a Stripe payment ref + stores the charge ref
 *   - an UNVERIFIED webhook changes nothing (invariant #3)
 *   - a verified paid webhook → invoice customer_paid + order settled; idempotent
 *   - a verified but non-paid (pending) webhook does not mark paid
 *
 * Skipped unless RUN_DB_TESTS=1 + DATABASE_URL are set.
 */
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { createHmac } from 'node:crypto';
import { PrismaClient } from '../generated/prisma';
import { ensureInvoiceForOrder, createCollectCharge, applyPaymentWebhook, getSettlementForOrder } from './settlement-repo';
import type { StripePaymentWebhook } from '../vendors';
import type { OrderState } from '@lintas/types';

const RUN = process.env.RUN_DB_TESTS === '1';
const d = RUN ? describe : describe.skip;
const prisma = new PrismaClient();
const TAG = 'itest_settle';

/** Build a Stripe webhook whose Stripe-Signature matches the raw body. */
function hook(orderId: string, opts: { amount?: number; type?: string } = {}): StripePaymentWebhook {
  const rawBody = JSON.stringify({
    id: `evt_${orderId}_${opts.type ?? 'paid'}`,
    type: opts.type ?? 'payment_intent.succeeded',
    data: {
      object: {
        id: `pi_${orderId}`,
        amount_received: opts.amount ?? 13_000_000,
        currency: 'idr',
        status: opts.type === 'payment_intent.processing' ? 'processing' : 'succeeded',
        metadata: { orderId },
      },
    },
  });
  const timestamp = Math.floor(Date.now() / 1000);
  const secret = process.env.STRIPE_WEBHOOK_SECRET ?? '';
  const sig = createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
  return { rawBody, signature: `t=${timestamp},v1=${sig}` };
}

async function wipe() {
  await prisma.invoice.deleteMany({ where: { orderId: { startsWith: `ord_${TAG}` } } });
  await prisma.order.deleteMany({ where: { id: { startsWith: `ord_${TAG}` } } });
  await prisma.customer.deleteMany({ where: { id: { startsWith: `cus_${TAG}` } } });
}

async function seedDelivered(suffix: string, opts: { allIn?: bigint; state?: OrderState } = {}) {
  const customerId = `cus_${TAG}_${suffix}`;
  const orderId = `ord_${TAG}_${suffix}`;
  await prisma.customer.create({ data: { id: customerId, companyName: 'Pabrik X' } });
  await prisma.order.create({
    data: { id: orderId, customerId, originKota: 'Balikpapan', destKota: 'Samarinda', weightTon: 30, truckClass: 'lowbed', state: opts.state ?? 'delivered', allInPrice: opts.allIn ?? 13_000_000n },
  });
  return { customerId, orderId };
}

d('M6 Slice A — settlement collect (live DB)', () => {
  beforeEach(async () => { await wipe(); });
  afterAll(async () => { await wipe(); await prisma.$disconnect(); });

  it('issues one invoice with the 8% split; idempotent', async () => {
    const s = await seedDelivered('a');
    const r1 = await ensureInvoiceForOrder(s.orderId);
    const r2 = await ensureInvoiceForOrder(s.orderId);
    expect(r1.ok && r2.ok).toBe(true);
    expect((r2 as { invoiceId: string }).invoiceId).toBe((r1 as { invoiceId: string }).invoiceId);
    const invs = await prisma.invoice.findMany({ where: { orderId: s.orderId } });
    expect(invs).toHaveLength(1);
    expect(invs[0]!.amount).toBe(13_000_000n);
    expect(invs[0]!.commissionAmount).toBe(1_040_000n);
    expect(invs[0]!.carrierPayoutAmount).toBe(11_960_000n);
    expect(invs[0]!.state).toBe('issued');
  });

  it('refuses to invoice an order that is not delivered', async () => {
    const s = await seedDelivered('a', { state: 'dispatched' });
    const r = await ensureInvoiceForOrder(s.orderId);
    expect(r.ok).toBe(false);
    expect((r as { error: string }).error).toBe('order_not_delivered');
  });

  it('createCollectCharge returns a Stripe payment ref and stores the charge ref', async () => {
    const s = await seedDelivered('a');
    const inv = await ensureInvoiceForOrder(s.orderId);
    const charge = await createCollectCharge((inv as { invoiceId: string }).invoiceId);
    expect(charge.ok).toBe(true);
    expect((charge as { data: { paymentRef: string | null } }).data.paymentRef).toBeTruthy();
    const stored = await prisma.invoice.findUniqueOrThrow({ where: { id: (inv as { invoiceId: string }).invoiceId } });
    expect(stored.paymentProviderRef).toBeTruthy();
  });

  it('rejects an unverified webhook (invariant #3) — no state change', async () => {
    const s = await seedDelivered('a');
    await ensureInvoiceForOrder(s.orderId);
    const forged: StripePaymentWebhook = { rawBody: hook(s.orderId).rawBody, signature: 't=1,v1=forged' };
    const r = await applyPaymentWebhook(forged);
    expect(r.ok).toBe(false);
    expect((r as { error: string }).error).toBe('bad_signature');
    const inv = await prisma.invoice.findFirstOrThrow({ where: { orderId: s.orderId } });
    expect(inv.state).toBe('issued'); // untouched
  });

  it('verified paid webhook → invoice customer_paid + order settled; idempotent', async () => {
    const s = await seedDelivered('a');
    await ensureInvoiceForOrder(s.orderId);
    const r1 = await applyPaymentWebhook(hook(s.orderId));
    expect(r1.ok && r1.applied).toBe(true);
    const inv = await prisma.invoice.findFirstOrThrow({ where: { orderId: s.orderId } });
    const order = await prisma.order.findUniqueOrThrow({ where: { id: s.orderId } });
    expect(inv.state).toBe('customer_paid');
    expect(inv.paidAt).not.toBeNull();
    expect(order.state).toBe('settled');

    const r2 = await applyPaymentWebhook(hook(s.orderId)); // re-delivered
    expect(r2.ok && (r2 as { applied: boolean }).applied).toBe(false); // idempotent no-op
  });

  it('a verified but pending webhook does not mark paid', async () => {
    const s = await seedDelivered('a');
    await ensureInvoiceForOrder(s.orderId);
    const r = await applyPaymentWebhook(hook(s.orderId, { type: 'payment_intent.processing' }));
    expect(r.ok && (r as { applied: boolean }).applied).toBe(false);
    const inv = await prisma.invoice.findFirstOrThrow({ where: { orderId: s.orderId } });
    expect(inv.state).toBe('issued');
  });

  it('a verified webhook with a mismatched amount does NOT settle (#2)', async () => {
    const s = await seedDelivered('a');
    await ensureInvoiceForOrder(s.orderId);
    const r = await applyPaymentWebhook(hook(s.orderId, { amount: 1_000_000 })); // underpaid vs 13,000,000
    expect(r.ok && (r as { applied: boolean }).applied).toBe(false);
    expect((await prisma.invoice.findFirstOrThrow({ where: { orderId: s.orderId } })).state).toBe('issued');
  });

  it('createCollectCharge reuses the open charge — no duplicate payment ref (#3)', async () => {
    const s = await seedDelivered('a');
    const inv = await ensureInvoiceForOrder(s.orderId);
    const id = (inv as { invoiceId: string }).invoiceId;
    const c1 = await createCollectCharge(id);
    const c2 = await createCollectCharge(id);
    expect(c1.ok && c2.ok).toBe(true);
    const ref1 = (c1 as { data: { paymentRef: string | null } }).data.paymentRef;
    const ref2 = (c2 as { data: { paymentRef: string | null } }).data.paymentRef;
    expect(ref2).toBe(ref1); // same payment ref reused, not a fresh charge
    expect((await prisma.invoice.findFirstOrThrow({ where: { orderId: s.orderId } })).collectPaymentRef).toBe(ref1);
  });

  it('getSettlementForOrder issues + returns the view', async () => {
    const s = await seedDelivered('a');
    const v = await getSettlementForOrder(s.orderId);
    expect(v).not.toBeNull();
    expect(v!.invoiceState).toBe('issued');
    expect(v!.amount).toBe('13000000');
  });
});
