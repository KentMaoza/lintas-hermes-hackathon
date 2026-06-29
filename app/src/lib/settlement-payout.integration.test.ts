/**
 * DB-gated integration test for M6 Slice B — payout (money out, gated). Proves:
 *   - no payout exists until the customer has paid (invariant #4)
 *   - a paid invoice yields one pending payout for the carrier-payout amount (idempotent)
 *   - disburse is blocked unless the invoice is customer_paid (invariant #4)
 *   - disburse records the ref and is idempotent
 *   - dispute: hold blocks disburse; resolve pays out
 *   - listPayoutsForCarrier reads route + amount
 *
 * Skipped unless RUN_DB_TESTS=1 + DATABASE_URL are set.
 */
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { PrismaClient } from '../generated/prisma';
import {
  ensureInvoiceForOrder, ensurePayoutForInvoice, disbursePayout, holdPayout, resolvePayout, listPayoutsForCarrier,
  getOrderSettlementStatus,
} from './settlement-repo';

const RUN = process.env.RUN_DB_TESTS === '1';
const d = RUN ? describe : describe.skip;
const prisma = new PrismaClient();
const TAG = 'itest_payout';

async function wipe() {
  const carrierIds = (await prisma.carrier.findMany({ where: { id: { startsWith: `car_${TAG}` } }, select: { id: true } })).map((c) => c.id);
  await prisma.payout.deleteMany({ where: { carrierId: { in: carrierIds.length ? carrierIds : ['__none__'] } } });
  await prisma.invoice.deleteMany({ where: { orderId: { startsWith: `ord_${TAG}` } } });
  await prisma.shipment.deleteMany({ where: { id: { startsWith: `shp_${TAG}` } } });
  await prisma.order.deleteMany({ where: { id: { startsWith: `ord_${TAG}` } } });
  if (carrierIds.length) {
    await prisma.truck.deleteMany({ where: { carrierId: { in: carrierIds } } });
    await prisma.driver.deleteMany({ where: { carrierId: { in: carrierIds } } });
    await prisma.carrier.deleteMany({ where: { id: { in: carrierIds } } });
  }
  await prisma.customer.deleteMany({ where: { id: { startsWith: `cus_${TAG}` } } });
}

/** Seed a delivered order + shipment + invoice; if paid, mark the invoice customer_paid. */
async function seed(suffix: string, opts: { paid?: boolean } = {}) {
  const paid = opts.paid ?? true;
  const carrierId = `car_${TAG}_${suffix}`, customerId = `cus_${TAG}_${suffix}`, orderId = `ord_${TAG}_${suffix}`;
  const shipmentId = `shp_${TAG}_${suffix}`, truckId = `trk_${TAG}_${suffix}`, driverId = `drv_${TAG}_${suffix}`;
  await prisma.carrier.create({ data: { id: carrierId, companyName: `PT ${suffix}`, status: 'verified', payoutBankName: 'BCA', payoutBankAcctNo: '123456', payoutBankAcctName: `PT ${suffix}` } });
  await prisma.truck.create({ data: { id: truckId, carrierId, type: 'lowbed', maxTon: 45, verificationStatus: 'verified', state: 'available' } });
  await prisma.driver.create({ data: { id: driverId, carrierId, name: `Driver ${suffix}`, verificationStatus: 'verified', joinCode: `JP-${TAG}-${suffix}` } });
  await prisma.customer.create({ data: { id: customerId, companyName: 'Pabrik X' } });
  await prisma.order.create({ data: { id: orderId, customerId, originKota: 'Balikpapan', destKota: 'Samarinda', weightTon: 30, truckClass: 'lowbed', state: paid ? 'settled' : 'delivered', allInPrice: 13_000_000n } });
  await prisma.shipment.create({ data: { id: shipmentId, orderId, carrierId, truckId, driverId, state: 'delivered' } });
  const inv = await ensureInvoiceForOrder(orderId);
  const invoiceId = (inv as { invoiceId: string }).invoiceId;
  if (paid) await prisma.invoice.update({ where: { id: invoiceId }, data: { state: 'customer_paid', paidAt: new Date() } });
  return { carrierId, orderId, invoiceId };
}

d('M6 Slice B — payout (live DB)', () => {
  beforeEach(async () => { await wipe(); });
  afterAll(async () => { await wipe(); await prisma.$disconnect(); });

  it('no payout until the customer has paid (invariant #4)', async () => {
    const s = await seed('a', { paid: false });
    const r = await ensurePayoutForInvoice(s.invoiceId);
    expect(r.ok).toBe(false);
    expect((r as { error: string }).error).toBe('not_customer_paid');
    expect(await prisma.payout.count({ where: { invoiceId: s.invoiceId } })).toBe(0);
  });

  it('paid invoice → one pending payout for the carrier-payout amount; idempotent', async () => {
    const s = await seed('a');
    const r1 = await ensurePayoutForInvoice(s.invoiceId);
    const r2 = await ensurePayoutForInvoice(s.invoiceId);
    expect(r1.ok && r2.ok).toBe(true);
    expect((r2 as { payoutId: string }).payoutId).toBe((r1 as { payoutId: string }).payoutId);
    const payouts = await prisma.payout.findMany({ where: { invoiceId: s.invoiceId } });
    expect(payouts).toHaveLength(1);
    expect(payouts[0]!.state).toBe('pending');
    expect(payouts[0]!.amount).toBe(11_960_000n); // 13M − 8%
    expect(payouts[0]!.carrierId).toBe(s.carrierId);
  });

  it('disburse is blocked unless the invoice is customer_paid (invariant #4)', async () => {
    const s = await seed('a', { paid: false });
    // manufacture a pending payout against the still-unpaid invoice to hit the gate directly
    const payoutId = `pay_${TAG}_manual`;
    await prisma.payout.create({ data: { id: payoutId, invoiceId: s.invoiceId, carrierId: s.carrierId, amount: 11_960_000n, state: 'pending' } });
    const r = await disbursePayout(payoutId);
    expect(r.ok).toBe(false);
    expect((r as { error: string }).error).toBe('not_customer_paid');
    expect((await prisma.payout.findUniqueOrThrow({ where: { id: payoutId } })).state).toBe('pending');
  });

  it('refuses to disburse to a carrier with no payout bank (#4)', async () => {
    const s = await seed('a');
    await prisma.carrier.update({ where: { id: s.carrierId }, data: { payoutBankName: null, payoutBankAcctNo: null } });
    const ep = await ensurePayoutForInvoice(s.invoiceId);
    const r = await disbursePayout((ep as { payoutId: string }).payoutId);
    expect(r.ok).toBe(false);
    expect((r as { error: string }).error).toBe('no_bank');
    expect((await prisma.payout.findUniqueOrThrow({ where: { id: (ep as { payoutId: string }).payoutId } })).state).toBe('pending');
  });

  it('disburses a paid payout, records the ref; idempotent', async () => {
    const s = await seed('a');
    const ep = await ensurePayoutForInvoice(s.invoiceId);
    const payoutId = (ep as { payoutId: string }).payoutId;
    expect((await disbursePayout(payoutId)).ok).toBe(true);
    const p = await prisma.payout.findUniqueOrThrow({ where: { id: payoutId } });
    expect(p.state).toBe('paid');
    expect(p.disbursementRef).toBeTruthy();
    expect(p.paidAt).not.toBeNull();
    expect((await disbursePayout(payoutId)).ok).toBe(true); // idempotent
  });

  it('dispute: hold blocks disburse; resolve pays out', async () => {
    const s = await seed('a');
    const ep = await ensurePayoutForInvoice(s.invoiceId);
    const payoutId = (ep as { payoutId: string }).payoutId;
    expect((await holdPayout(payoutId)).ok).toBe(true);
    expect((await prisma.payout.findUniqueOrThrow({ where: { id: payoutId } })).state).toBe('held');
    const bad = await disbursePayout(payoutId); // can't disburse a held payout
    expect(bad.ok).toBe(false);
    expect((bad as { error: string }).error).toBe('bad_state');
    expect((await resolvePayout(payoutId)).ok).toBe(true);
    expect((await prisma.payout.findUniqueOrThrow({ where: { id: payoutId } })).state).toBe('paid');
  });

  it('listPayoutsForCarrier reads route + amount', async () => {
    const s = await seed('a');
    await ensurePayoutForInvoice(s.invoiceId);
    const list = await listPayoutsForCarrier(s.carrierId);
    expect(list).toHaveLength(1);
    expect(list[0]!.amount).toBe('11960000');
    expect(list[0]!.destKota).toBe('Samarinda');
  });

  it('fully-closed signal (Wave 5): customer_paid (money in) vs closed (money out)', async () => {
    const s = await seed('a'); // settled order + customer_paid invoice
    const ep = await ensurePayoutForInvoice(s.invoiceId);
    // settled + pending payout → money IN but not yet OUT
    let st = await getOrderSettlementStatus(s.orderId);
    expect(st!.phase).toBe('customer_paid');
    expect(st!.fullyClosed).toBe(false);
    // disburse → fully closed out
    await disbursePayout((ep as { payoutId: string }).payoutId);
    st = await getOrderSettlementStatus(s.orderId);
    expect(st!.phase).toBe('closed');
    expect(st!.fullyClosed).toBe(true);
  });

  it('fully-closed signal: a delivered-but-unpaid order is open, never closed', async () => {
    const s = await seed('b', { paid: false }); // delivered, invoice issued, customer not paid
    const st = await getOrderSettlementStatus(s.orderId);
    expect(st!.orderState).toBe('delivered');
    expect(st!.phase).toBe('open');
    expect(st!.fullyClosed).toBe(false);
  });
});
