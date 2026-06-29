import { prisma } from '@/lib/db';
import { genId } from '@/lib/ids';
import { classifyRateItemSanity, type NormalizedRateItem, type RateBasis, RATE_BASES } from '@/lib/quote';
import { TRUCK_CLASS_KEYS, type TruckClassKey } from '@lintas/classifier';

/**
 * Carrier rate-card persistence (Phase P1, DECISIONS D1/D7). Pricing is FREE self-serve, editable
 * ANY TIME by a draft OR verified carrier — it is NEVER routed through the company-edit policy
 * (`assertEditable`/`canEditCompanyField`); a carrier authoring its own prices is not a locked
 * legal/money field. Display + persist ONLY — no money charge is wired (gated on 1.6/1.9).
 *
 * The stored model is normalized + class-keyed (`RateItem`), so sourcing resolves a clean class
 * lookup (quote.ts `resolveQuote`) rather than re-parsing free text at sourcing time. Sanity
 * (D2): a `reject` item is dropped (not persisted); a `soft_warn` item is persisted with
 * `opsFlagged=true` for ops review.
 */

export interface RateItemInput {
  cls: string; // validated to a TruckClassKey
  routeKey?: string | null;
  amountIDR: number;
  basis: string; // validated to a RateBasis
  rawSource?: string | null;
  confidence?: string | null;
}

export interface StoredRateItem extends NormalizedRateItem {
  id: string;
  rawSource: string | null;
  confidence: string | null;
  opsFlagged: boolean;
}
export interface RateCardView {
  exists: boolean;
  updatedAt: Date | null;
  items: StoredRateItem[];
}

const isClass = (c: string): c is TruckClassKey => (TRUCK_CLASS_KEYS as readonly string[]).includes(c);
const isBasis = (b: string): b is RateBasis => (RATE_BASES as readonly string[]).includes(b);

/** Read a carrier's rate card as normalized items (empty when none authored yet). */
export async function getRateCard(carrierId: string): Promise<RateCardView> {
  const card = await prisma.carrierRateCard.findUnique({ where: { carrierId } });
  if (!card) return { exists: false, updatedAt: null, items: [] };
  const rows = await prisma.rateItem.findMany({ where: { rateCardId: card.id }, orderBy: { createdAt: 'asc' } });
  return {
    exists: true,
    updatedAt: card.updatedAt,
    items: rows.map((r) => ({
      id: r.id, cls: r.cls as TruckClassKey, routeKey: r.routeKey,
      amountIDR: Number(r.amountIDR), basis: r.basis as RateBasis,
      rawSource: r.rawSource, confidence: r.confidence, opsFlagged: r.opsFlagged,
    })),
  };
}

/** The quote-affecting items a sourcing resolve uses (drops nothing extra; reads back what was saved). */
export async function rateItemsForCarrier(carrierId: string): Promise<NormalizedRateItem[]> {
  const card = await getRateCard(carrierId);
  return card.items.map((i) => ({ cls: i.cls, routeKey: i.routeKey, amountIDR: i.amountIDR, basis: i.basis }));
}

/**
 * Replace a carrier's rate card with the given normalized items (the carrier has confirmed the
 * class per row in the UI; free-text parsing happens in the UI via `parseRateText`, not here).
 * Each item is sanity-classed: `reject` dropped, `soft_warn` persisted with `opsFlagged=true`.
 * Idempotent upsert of the card + a full replace of its items, in one transaction. Returns counts.
 * NOT `assertEditable`-gated (D1/D7) — a verified carrier saves freely.
 */
export async function saveRateCard(carrierId: string, items: RateItemInput[]): Promise<{ saved: number; flagged: number; rejected: number }> {
  let rejected = 0;
  let flagged = 0;
  const rows = items
    .map((raw) => {
      const cls = raw.cls;
      const basis = raw.basis;
      if (!isClass(cls) || !isBasis(basis)) { rejected++; return null; }
      const item: NormalizedRateItem = { cls, routeKey: raw.routeKey?.trim() || null, amountIDR: Math.round(raw.amountIDR), basis };
      const sanity = classifyRateItemSanity(item);
      if (sanity === 'reject') { rejected++; return null; }
      if (sanity === 'soft_warn') flagged++;
      return { item, opsFlagged: sanity === 'soft_warn', rawSource: raw.rawSource?.trim() || null, confidence: raw.confidence ?? null };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  await prisma.$transaction(async (tx) => {
    const existing = await tx.carrierRateCard.findUnique({ where: { carrierId }, select: { id: true } });
    const cardId = existing?.id ?? genId('rateCard');
    if (existing) {
      await tx.carrierRateCard.update({ where: { id: cardId }, data: { updatedAt: new Date() } });
      await tx.rateItem.deleteMany({ where: { rateCardId: cardId } });
    } else {
      await tx.carrierRateCard.create({ data: { id: cardId, carrierId } });
    }
    if (rows.length) {
      await tx.rateItem.createMany({
        data: rows.map((r) => ({
          id: genId('rateItem'), rateCardId: cardId, cls: r.item.cls, routeKey: r.item.routeKey,
          amountIDR: BigInt(r.item.amountIDR), basis: r.item.basis, rawSource: r.rawSource,
          confidence: r.confidence, opsFlagged: r.opsFlagged,
        })),
      });
    }
  });
  return { saved: rows.length, flagged, rejected };
}

/** Batch-load the rate items for many carriers at once (sourcing's per-carrier resolve). */
export async function rateItemsForCarriers(carrierIds: string[]): Promise<Map<string, NormalizedRateItem[]>> {
  const out = new Map<string, NormalizedRateItem[]>();
  if (carrierIds.length === 0) return out;
  const cards = await prisma.carrierRateCard.findMany({ where: { carrierId: { in: carrierIds } }, select: { id: true, carrierId: true } });
  if (cards.length === 0) return out;
  const cardToCarrier = new Map(cards.map((c) => [c.id, c.carrierId]));
  const rows = await prisma.rateItem.findMany({ where: { rateCardId: { in: cards.map((c) => c.id) } } });
  for (const r of rows) {
    const carrierId = cardToCarrier.get(r.rateCardId);
    if (!carrierId) continue;
    const list = out.get(carrierId) ?? [];
    list.push({ cls: r.cls as TruckClassKey, routeKey: r.routeKey, amountIDR: Number(r.amountIDR), basis: r.basis as RateBasis });
    out.set(carrierId, list);
  }
  return out;
}
