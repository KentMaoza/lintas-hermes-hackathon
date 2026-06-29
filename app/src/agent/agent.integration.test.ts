import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { PrismaClient } from '../generated/prisma';
import { runHermesDemo } from './run';

const RUN = process.env.RUN_DB_TESTS === '1';
const d = RUN ? describe : describe.skip;
const prisma = new PrismaClient();
const TAG = 'itest_agent';

async function wipe() {
  await prisma.agentBudgetEvent.deleteMany({ where: { runId: { startsWith: `agt_${TAG}` } } });
  await prisma.agentAction.deleteMany({ where: { runId: { startsWith: `agt_${TAG}` } } });
  await prisma.agentRun.deleteMany({ where: { id: { startsWith: `agt_${TAG}` } } });
  await prisma.message.deleteMany({ where: { dedupKey: { startsWith: `agent:${TAG}` } } });
  await prisma.thread.deleteMany({ where: { carrierId: `car_${TAG}` } });
  await prisma.invoice.deleteMany({ where: { orderId: `ord_${TAG}` } });
  await prisma.payout.deleteMany({ where: { carrierId: `car_${TAG}` } });
  await prisma.rateItem.deleteMany({ where: { rateCardId: `rcd_${TAG}` } });
  await prisma.carrierRateCard.deleteMany({ where: { id: `rcd_${TAG}` } });
  await prisma.truck.deleteMany({ where: { carrierId: `car_${TAG}` } });
  await prisma.order.deleteMany({ where: { id: `ord_${TAG}` } });
  await prisma.customer.deleteMany({ where: { id: `cus_${TAG}` } });
  await prisma.carrier.deleteMany({ where: { id: `car_${TAG}` } });
}

async function seed() {
  await prisma.customer.create({ data: { id: `cus_${TAG}`, companyName: 'PT Demo Customer' } });
  await prisma.carrier.create({ data: { id: `car_${TAG}`, companyName: 'PT Demo Carrier', status: 'verified', reputationScore: 97 } });
  await prisma.truck.create({
    data: {
      id: `trk_${TAG}`,
      carrierId: `car_${TAG}`,
      type: 'lowbed',
      maxTon: 45,
      verificationStatus: 'verified',
      state: 'available',
      plate: 'KT 9000 DEMO',
    },
  });
  await prisma.carrierRateCard.create({ data: { id: `rcd_${TAG}`, carrierId: `car_${TAG}` } });
  await prisma.rateItem.create({
    data: {
      id: `rit_${TAG}`,
      rateCardId: `rcd_${TAG}`,
      cls: 'lowbed',
      routeKey: 'balikpapan__samarinda',
      amountIDR: 6_900_000n,
      basis: 'flat',
    },
  });
  await prisma.order.create({
    data: {
      id: `ord_${TAG}`,
      customerId: `cus_${TAG}`,
      originKota: 'Balikpapan',
      destKota: 'Samarinda',
      distanceKm: 115,
      cargoDesc: 'Excavator with phone 081234567890 should never reach audit',
      cargoMode: 'unit',
      truckClass: 'lowbed',
      weightTon: 30,
      trucksNeeded: 1,
      chosenCarrierId: `car_${TAG}`,
      state: 'sourcing',
    },
  });
}

d('Hermes agent sidecar audit (live DB)', () => {
  beforeEach(async () => { await wipe(); await seed(); });
  afterAll(async () => { await wipe(); await prisma.$disconnect(); });

  it('runs the sidecar, writes audit rows, posts only an in-app notice, and leaves settlement untouched', async () => {
    const invoicesBefore = await prisma.invoice.count({ where: { orderId: `ord_${TAG}` } });
    const payoutsBefore = await prisma.payout.count({ where: { carrierId: `car_${TAG}` } });

    const result = await runHermesDemo({
      runId: `agt_${TAG}_run`,
      orderId: `ord_${TAG}`,
      budgetLimitRupiah: 20_000,
      postSystemNotice: true,
      dedupKey: `agent:${TAG}:notice`,
    });

    expect(result.runId).toBe(`agt_${TAG}_run`);
    expect(result.actions.length).toBeGreaterThanOrEqual(6);
    const run = await prisma.agentRun.findUniqueOrThrow({ where: { id: `agt_${TAG}_run` } });
    expect(run).toMatchObject({
      operator: 'hermes',
      runtime: 'nemoclaw',
      orderId: `ord_${TAG}`,
      routeLabel: 'Balikpapan -> Samarinda',
      status: 'completed',
    });
    expect(run.summary ?? '').not.toMatch(/\d{8,}/);

    const actions = await prisma.agentAction.findMany({ where: { runId: run.id }, orderBy: { createdAt: 'asc' } });
    expect(actions.map((a) => a.toolName)).toEqual(expect.arrayContaining([
      'readPendingOrders',
      'readCarrierCapacity',
      'rankCarrierOptions',
      'draftOpsDecision',
      'requestStripeProcurement',
      'postCarrierSystemNotice',
    ]));
    expect(actions.map((a) => `${a.inputSummary ?? ''} ${a.outputSummary ?? ''}`).join(' ')).not.toMatch(/\d{8,}/);

    expect(await prisma.invoice.count({ where: { orderId: `ord_${TAG}` } })).toBe(invoicesBefore);
    expect(await prisma.payout.count({ where: { carrierId: `car_${TAG}` } })).toBe(payoutsBefore);

    const notice = await prisma.message.findUniqueOrThrow({ where: { dedupKey: `agent:${TAG}:notice` } });
    expect(notice.senderRole).toBe('system');
    expect(notice.body).toMatch(/Hermes/);
    expect(notice.body).not.toMatch(/\d{8,}/);
  });
});
