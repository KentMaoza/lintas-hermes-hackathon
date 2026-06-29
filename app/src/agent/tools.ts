import { prisma } from '@/lib/db';
import { findMatchingCarriers } from '@/lib/sourcing-repo';
import { truckTypesForClass, type CarrierMatch } from '@/lib/sourcing';
import { rateItemsForCarriers } from '@/lib/rate-card-repo';
import { resolveQuote } from '@/lib/quote';
import { safePostSystemMessage } from '@/lib/system-channel-repo';
import { formatIDR } from '@lintas/types';
import { TRUCK_CLASS_KEYS, type TruckClassKey } from '@lintas/classifier';
import { resolveNvidia, resolveStripeProjects } from '@/vendors';
import type { NvidiaReasonResult, StripeProcurementResult } from '@/vendors';
import { createAgentBudgetEvent } from './repo';
import { sanitizeAgentSummary } from './sanitize';

const VALID_CLASSES: ReadonlySet<string> = new Set(TRUCK_CLASS_KEYS);

export { sanitizeAgentSummary } from './sanitize';

export type AgentToolName =
  | 'readPendingOrders'
  | 'readCarrierCapacity'
  | 'rankCarrierOptions'
  | 'draftOpsDecision'
  | 'postCarrierSystemNotice'
  | 'recordAgentBudgetEvent'
  | 'requestStripeProcurement';

export interface PendingOrderView {
  orderId: string;
  routeLabel: string;
  truckClass: TruckClassKey | null;
  weightTon: number;
  trucksNeeded: number;
  distanceKm: number;
  routeKey: string;
  chosenCarrierId: string | null;
}

export interface CarrierCapacityView {
  carrierId: string;
  name: string;
  reliability: number | null;
  availableTrucks: number;
  representativeTruckId: string;
  priceIDR: number;
  priceLabel: string;
  source: 'carrier' | 'lintas_estimate';
}

export interface RankedCarrierView extends CarrierCapacityView {
  rank: number;
}

function isTruckClass(value: string | null): value is TruckClassKey {
  return !!value && VALID_CLASSES.has(value);
}

function routeLabel(origin: string | null, dest: string | null): string {
  return `${origin ?? 'unknown'} -> ${dest ?? 'unknown'}`;
}

function routeKeyPart(value: string | null): string {
  return (value ?? 'unknown').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'unknown';
}

function routeKeyForOrder(order: { originKab: string | null; destKab: string | null; originKota: string | null; destKota: string | null }): string {
  return `${routeKeyPart(order.originKab ?? order.originKota)}__${routeKeyPart(order.destKab ?? order.destKota)}`;
}

export async function readPendingOrders(input: { orderId?: string }): Promise<{ orders: PendingOrderView[] }> {
  const rows = await prisma.order.findMany({
    where: input.orderId
      ? { id: input.orderId }
      : { state: { in: ['sourcing', 'awaiting_acceptance'] } },
    select: {
      id: true,
      originKab: true,
      originKota: true,
      destKab: true,
      destKota: true,
      truckClass: true,
      weightTon: true,
      trucksNeeded: true,
      distanceKm: true,
      chosenCarrierId: true,
    },
    orderBy: { createdAt: 'desc' },
    take: input.orderId ? 1 : 5,
  });
  return {
    orders: rows.map((o) => ({
      orderId: o.id,
      routeLabel: routeLabel(o.originKota, o.destKota),
      truckClass: isTruckClass(o.truckClass) ? o.truckClass : null,
      weightTon: o.weightTon ?? 0,
      trucksNeeded: Math.max(1, o.trucksNeeded ?? 1),
      distanceKm: o.distanceKm ?? 0,
      routeKey: routeKeyForOrder(o),
      chosenCarrierId: o.chosenCarrierId,
    })),
  };
}

async function countAvailableTrucks(match: CarrierMatch, order: PendingOrderView): Promise<number> {
  if (!order.truckClass) return 0;
  return prisma.truck.count({
    where: {
      carrierId: match.carrier.id,
      verificationStatus: 'verified',
      type: { in: truckTypesForClass(order.truckClass) },
      maxTon: order.weightTon > 0 ? { gte: order.weightTon } : { not: null },
      state: 'available',
      deletedAt: null,
    },
  });
}

export async function readCarrierCapacity(input: { order: PendingOrderView }): Promise<{ carriers: CarrierCapacityView[] }> {
  const order = input.order;
  if (!order.truckClass) return { carriers: [] };
  const matches = await findMatchingCarriers(order.truckClass, order.weightTon, order.trucksNeeded);
  const items = await rateItemsForCarriers(matches.map((m) => m.carrier.id));
  const carriers = await Promise.all(matches.map(async (m) => {
    const quote = resolveQuote(items.get(m.carrier.id) ?? [], { cls: order.truckClass!, routeKey: order.routeKey, distanceKm: order.distanceKm });
    const availableTrucks = await countAvailableTrucks(m, order);
    return {
      carrierId: m.carrier.id,
      name: m.carrier.companyName,
      reliability: m.carrier.reputationScore,
      availableTrucks,
      representativeTruckId: m.truck.id,
      priceIDR: quote.amountIDR,
      priceLabel: formatIDR(quote.amountIDR),
      source: quote.source,
    };
  }));
  return { carriers };
}

export function rankCarrierOptions(input: { carriers: CarrierCapacityView[] }): { carriers: RankedCarrierView[] } {
  return {
    carriers: input.carriers.map((c, i) => ({ ...c, rank: i + 1 })),
  };
}

export async function draftOpsDecision(input: { order: PendingOrderView; carriers: RankedCarrierView[] }): Promise<NvidiaReasonResult> {
  return resolveNvidia().reason({
    orderId: input.order.orderId,
    routeLabel: input.order.routeLabel,
    carriers: input.carriers.map((c) => ({
      carrierId: c.carrierId,
      name: c.name,
      reliability: c.reliability,
      availableTrucks: c.availableTrucks,
      priceLabel: c.priceLabel,
    })),
  });
}

export async function postCarrierSystemNotice(input: {
  carrierId: string | null;
  order: PendingOrderView;
  decision: NvidiaReasonResult;
  stripeStatus: string;
  dedupKey?: string;
}): Promise<{ posted: boolean }> {
  if (!input.carrierId) return { posted: false };
  const body = sanitizeAgentSummary(
    `Hermes ops check: ${input.order.routeLabel} reviewed under NemoClaw. Nemotron risk: ${input.decision.risk}. Stripe budget check: ${input.stripeStatus}. No payment state changed.`,
  );
  await safePostSystemMessage(input.carrierId, body, input.dedupKey);
  return { posted: true };
}

export async function recordAgentBudgetEvent(input: {
  runId: string;
  provider: string;
  purpose: string;
  amountRupiah: number;
  status: string;
  providerRef?: string;
}): Promise<{ budgetEventId: string }> {
  return { budgetEventId: await createAgentBudgetEvent(input) };
}

export async function requestStripeProcurement(input: {
  runId: string;
  provider: string;
  purpose: string;
  amountRupiah: number;
  budgetLimitRupiah: number;
  ref?: string;
}): Promise<StripeProcurementResult> {
  const result = await resolveStripeProjects().requestProcurement(input);
  await createAgentBudgetEvent({
    runId: input.runId,
    provider: input.provider,
    purpose: input.purpose,
    amountRupiah: input.amountRupiah,
    status: result.status,
    providerRef: result.providerRef,
  });
  return result;
}

export const AGENT_TOOLS: Record<AgentToolName, unknown> = {
  readPendingOrders,
  readCarrierCapacity,
  rankCarrierOptions,
  draftOpsDecision,
  postCarrierSystemNotice,
  recordAgentBudgetEvent,
  requestStripeProcurement,
};
