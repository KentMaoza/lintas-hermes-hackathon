import { prisma } from '@/lib/db';

/**
 * Pilot metrics (monitoring, BUILD-PLAN-MONITORING Item 2). Answers the pilot's riskiest question
 * (DECISIONS 1.1 — "does the dispatcher accept fast and decline rarely?") + the lifecycle/settlement
 * health, computed entirely from data the app ALREADY stores in Postgres. No third-party analytics,
 * no PII leaves — this is an ops read for the /admin view only.
 *
 * Scoped for PILOT volume: counts use `groupBy`; latency reads fetch only the relevant rows
 * (accepted offers, delivered shipments, invoices/payouts). If the dataset grows large this becomes
 * windowed/bounded, but at ~10–100 loads it is trivial.
 */

export interface PilotMetrics {
  offers: {
    total: number;
    accepted: number;
    declined: number;
    timedOut: number;
    pending: number;
    superseded: number;
    acceptRatePct: number | null; // accepted / (accepted + declined + timed_out)
    medianAcceptSec: number | null; // median(respondedAt − createdAt) for accepted offers
  };
  cascade: {
    ordersWithOffers: number;
    avgOffersPerOrder: number | null; // cascade-depth proxy (offers per order)
    maxOffersOnAnOrder: number;
  };
  orders: {
    total: number;
    byState: Record<string, number>; // the sourcing → dispatched → delivered → settled funnel
  };
  delivery: {
    deliveredShipments: number;
    avgTransitHours: number | null; // podAt − weighbridgeInAt
    avgPingsPerDeliveredShipment: number | null; // gps_ping density (feeds the 1.10 calibration)
  };
  settlement: {
    invoicesIssued: number;
    invoicesPaid: number;
    avgPaymentLatencyHours: number | null; // Invoice.paidAt − issuedAt
    payoutsPaid: number;
    avgPayoutLatencyHours: number | null; // Payout.paidAt − Invoice.paidAt
  };
  generatedAt: string;
}

const avg = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;
const round1 = (n: number): number => Math.round(n * 10) / 10;

export async function getPilotMetrics(): Promise<PilotMetrics> {
  const [offerStateGroups, acceptedOffers, offerByOrder, orderStateGroups, deliveredShipments, invoices, paidPayouts] =
    await Promise.all([
      prisma.offer.groupBy({ by: ['state'], _count: { _all: true } }),
      prisma.offer.findMany({ where: { state: 'accepted', respondedAt: { not: null } }, select: { createdAt: true, respondedAt: true } }),
      prisma.offer.groupBy({ by: ['orderId'], _count: { _all: true } }),
      prisma.order.groupBy({ by: ['state'], _count: { _all: true } }),
      prisma.shipment.findMany({ where: { state: 'delivered', weighbridgeInAt: { not: null }, podAt: { not: null } }, select: { id: true, weighbridgeInAt: true, podAt: true } }),
      prisma.invoice.findMany({ select: { id: true, state: true, issuedAt: true, paidAt: true } }),
      prisma.payout.findMany({ where: { state: 'paid', paidAt: { not: null } }, select: { invoiceId: true, paidAt: true } }),
    ]);

  // gps-ping density over the delivered shipments (a 2nd phase — needs their ids).
  const deliveredIds = deliveredShipments.map((s) => s.id);
  const pingGroups = deliveredIds.length
    ? await prisma.milestone.groupBy({ by: ['shipmentId'], where: { shipmentId: { in: deliveredIds }, type: 'gps_ping' }, _count: { _all: true } })
    : [];

  // ---- offers ----
  const stateCount = (s: string): number => offerStateGroups.find((g) => g.state === s)?._count._all ?? 0;
  const accepted = stateCount('accepted');
  const declined = stateCount('declined');
  const timedOut = stateCount('timed_out');
  const pending = stateCount('pending');
  const superseded = stateCount('superseded');
  const decided = accepted + declined + timedOut;

  const acceptLatenciesSec = acceptedOffers
    .map((o) => (o.respondedAt ? (o.respondedAt.getTime() - o.createdAt.getTime()) / 1000 : null))
    .filter((n): n is number => n !== null && n >= 0)
    .sort((a, b) => a - b);
  const mid = acceptLatenciesSec[Math.floor(acceptLatenciesSec.length / 2)];
  const medianAcceptSec = mid === undefined ? null : Math.round(mid);

  // ---- cascade ----
  const offerCounts = offerByOrder.map((g) => g._count._all);
  const ordersWithOffers = offerCounts.length;

  // ---- orders funnel ----
  const byState: Record<string, number> = {};
  for (const g of orderStateGroups) byState[g.state] = g._count._all;

  // ---- delivery ----
  const transitHours = deliveredShipments
    .map((s) => (s.weighbridgeInAt && s.podAt ? (s.podAt.getTime() - s.weighbridgeInAt.getTime()) / 3_600_000 : null))
    .filter((n): n is number => n !== null && n >= 0);
  const totalPings = pingGroups.reduce((a, g) => a + g._count._all, 0);

  // ---- settlement ----
  const invoicePaidAt = new Map(invoices.map((i) => [i.id, i.paidAt]));
  const paymentLatencies = invoices
    .filter((i) => i.paidAt)
    .map((i) => (i.paidAt!.getTime() - i.issuedAt.getTime()) / 3_600_000)
    .filter((n) => n >= 0);
  const payoutLatencies = paidPayouts
    .map((p) => {
      const ip = invoicePaidAt.get(p.invoiceId);
      return ip && p.paidAt ? (p.paidAt.getTime() - ip.getTime()) / 3_600_000 : null;
    })
    .filter((n): n is number => n !== null && n >= 0);

  return {
    offers: {
      total: accepted + declined + timedOut + pending + superseded,
      accepted,
      declined,
      timedOut,
      pending,
      superseded,
      acceptRatePct: decided ? Math.round((accepted / decided) * 100) : null,
      medianAcceptSec,
    },
    cascade: {
      ordersWithOffers,
      avgOffersPerOrder: ordersWithOffers ? round1(avg(offerCounts)) : null,
      maxOffersOnAnOrder: offerCounts.reduce((m, n) => (n > m ? n : m), 0),
    },
    orders: {
      total: orderStateGroups.reduce((a, g) => a + g._count._all, 0),
      byState,
    },
    delivery: {
      deliveredShipments: deliveredShipments.length,
      avgTransitHours: transitHours.length ? round1(avg(transitHours)) : null,
      avgPingsPerDeliveredShipment: deliveredShipments.length ? round1(totalPings / deliveredShipments.length) : null,
    },
    settlement: {
      invoicesIssued: invoices.length,
      invoicesPaid: invoices.filter((i) => i.paidAt != null).length, // "was paid" (paidAt persists across later states) — matches the latency population
      avgPaymentLatencyHours: paymentLatencies.length ? round1(avg(paymentLatencies)) : null,
      payoutsPaid: paidPayouts.length,
      avgPayoutLatencyHours: payoutLatencies.length ? round1(avg(payoutLatencies)) : null,
    },
    generatedAt: new Date().toISOString(),
  };
}
