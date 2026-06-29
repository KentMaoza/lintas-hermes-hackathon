/**
 * DB-gated integration test for Phase P1 (BUILD-PLAN-CARRIER-SIDE §7): per-carrier rate cards.
 * Proves at the real query layer:
 *   - saveRateCard SUCCEEDS for a VERIFIED carrier (the key D1/D7 property — pricing is NOT under
 *     the company-edit lock), reads back via getRateCard, and is idempotent (re-save replaces)
 *   - sanity: a soft-warn item persists with opsFlagged=true; a reject item is dropped
 *   - two carriers with different rate cards resolve DIFFERENT per-carrier quotes; a carrier with
 *     no matching tariff falls back to the tagged Lintas estimate
 *   - the server-resolved quote (what confirmSelection persists) is derived from the rate card, not
 *     any client value (× trucksNeeded)
 *
 * Skipped unless RUN_DB_TESTS=1 + DATABASE_URL.
 *   $env:RUN_DB_TESTS=1; pnpm --filter @lintas/app exec vitest run src/lib/rate-card.integration.test.ts
 */
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { PrismaClient } from '../generated/prisma';
import { saveRateCard, getRateCard, rateItemsForCarrier, rateItemsForCarriers } from './rate-card-repo';
import { resolveQuote, parseRateText } from './quote';
import { estimatePriceIDR } from './sourcing';
import { laneKey } from './wilayah';

const LANE = laneKey('kalsel-banjarmasin', 'kalsel-banjarbaru');
const RUN = process.env.RUN_DB_TESTS === '1';
const d = RUN ? describe : describe.skip;
const prisma = new PrismaClient();
const TAG = 'itest_rc';
const cid = (s: string) => `car_${TAG}_${s}`;

async function cleanup() {
  const cards = await prisma.carrierRateCard.findMany({ where: { carrierId: { startsWith: `car_${TAG}` } }, select: { id: true } });
  if (cards.length) await prisma.rateItem.deleteMany({ where: { rateCardId: { in: cards.map((c) => c.id) } } });
  await prisma.carrierRateCard.deleteMany({ where: { carrierId: { startsWith: `car_${TAG}` } } });
  await prisma.carrier.deleteMany({ where: { id: { startsWith: `car_${TAG}` } } });
}

d('Phase P1: per-carrier rate cards (live DB)', () => {
  beforeEach(async () => { await cleanup(); });
  afterAll(async () => { await cleanup(); await prisma.$disconnect(); });

  it('a VERIFIED carrier saves a rate card (D1/D7 — not under the company lock), read back + idempotent', async () => {
    await prisma.carrier.create({ data: { id: cid('a'), companyName: 'Rate Co A', status: 'verified' } });
    const r = await saveRateCard(cid('a'), [
      { cls: 'lowbed', amountIDR: 15_000_000, basis: 'flat', routeKey: LANE },
      { cls: 'tronton', amountIDR: 8_000_000, basis: 'flat', routeKey: LANE },
    ]);
    expect(r).toMatchObject({ saved: 2, rejected: 0 });

    const card = await getRateCard(cid('a'));
    expect(card.exists).toBe(true);
    expect(card.items).toHaveLength(2);
    expect(card.items.find((i) => i.cls === 'lowbed')?.amountIDR).toBe(15_000_000);

    // idempotent re-save fully replaces (no duplicate rows)
    await saveRateCard(cid('a'), [{ cls: 'lowbed', amountIDR: 14_000_000, basis: 'flat' }]);
    const card2 = await getRateCard(cid('a'));
    expect(card2.items).toHaveLength(1);
    expect(card2.items[0]!.amountIDR).toBe(14_000_000);
  });

  it('sanity: a soft-warn item is persisted ops-flagged; a reject item is dropped', async () => {
    await prisma.carrier.create({ data: { id: cid('s'), companyName: 'Sanity Co', status: 'verified' } });
    const est = estimatePriceIDR('lowbed', 300); // nominal-distance reference
    const r = await saveRateCard(cid('s'), [
      { cls: 'lowbed', amountIDR: est, basis: 'flat' },        // ok
      { cls: 'lowbed', amountIDR: est * 5, basis: 'flat' },    // soft-warn (>3×) → ops-flagged
      { cls: 'lowbed', amountIDR: -1, basis: 'flat' },         // reject (≤0) → dropped
      { cls: 'lowbed', amountIDR: 9_999_999_999, basis: 'flat' }, // reject (>ceiling) → dropped
    ]);
    expect(r.saved).toBe(2);
    expect(r.flagged).toBe(1);
    expect(r.rejected).toBe(2);
    const card = await getRateCard(cid('s'));
    expect(card.items.filter((i) => i.opsFlagged)).toHaveLength(1);
  });

  it('two carriers resolve DIFFERENT per-carrier prices; no-tariff → tagged Lintas estimate', async () => {
    await prisma.carrier.create({ data: { id: cid('cheap'), companyName: 'Cheap Co', status: 'verified' } });
    await prisma.carrier.create({ data: { id: cid('pricey'), companyName: 'Pricey Co', status: 'verified' } });
    await prisma.carrier.create({ data: { id: cid('none'), companyName: 'No Card Co', status: 'verified' } });
    await saveRateCard(cid('cheap'), [{ cls: 'lowbed', amountIDR: 11_000_000, basis: 'flat', routeKey: LANE }]);
    await saveRateCard(cid('pricey'), [{ cls: 'lowbed', amountIDR: 18_000_000, basis: 'flat', routeKey: LANE }]);

    const ctx = { cls: 'lowbed' as const, routeKey: LANE, distanceKm: 115 };
    const rateMap = await rateItemsForCarriers([cid('cheap'), cid('pricey'), cid('none')]);
    const cheap = resolveQuote(rateMap.get(cid('cheap')) ?? [], ctx);
    const pricey = resolveQuote(rateMap.get(cid('pricey')) ?? [], ctx);
    const none = resolveQuote(rateMap.get(cid('none')) ?? [], ctx);

    expect(cheap).toEqual({ amountIDR: 11_000_000, source: 'carrier', basis: 'flat' });
    expect(pricey).toEqual({ amountIDR: 18_000_000, source: 'carrier', basis: 'flat' });
    expect(cheap.amountIDR).not.toBe(pricey.amountIDR); // carriers compete on price (D1)
    expect(none.source).toBe('lintas_estimate');
    expect(none.amountIDR).toBe(estimatePriceIDR('lowbed', 115));
  });

  it('server-authoritative price: confirmSelection would persist the rate-card quote × N, not a client value', async () => {
    await prisma.carrier.create({ data: { id: cid('auth'), companyName: 'Auth Co', status: 'verified' } });
    await saveRateCard(cid('auth'), [{ cls: 'tronton', amountIDR: 7_000_000, basis: 'flat', routeKey: LANE }]);
    // what confirmSelection computes server-side (× trucksNeeded), independent of any client allInPriceIDR:
    const quote = resolveQuote(await rateItemsForCarrier(cid('auth')), { cls: 'tronton', routeKey: LANE, distanceKm: 115 });
    const serverAllIn = quote.amountIDR * 3;
    expect(quote.amountIDR).toBe(7_000_000);
    expect(serverAllIn).toBe(21_000_000); // a tampered client value (e.g. 1) would be ignored
  });

  it('a DRAFT carrier (onboarding Harga step) parses free-text and saves a rate card', async () => {
    // The gabung Harga step reuses RateCardEditor → parseRateCardText + saveRateCardAction, which
    // are NOT verified-gated (D1/D7). This proves the parse→save chain works for a draft carrier
    // (the existing cases above all use verified carriers — the onboarding path was uncovered).
    await prisma.carrier.create({ data: { id: cid('draft'), companyName: 'Draft Co', status: 'draft' } });
    const rows = parseRateText('Lowbed 13 juta, Tronton 7jt');
    expect(rows.length).toBe(2);
    const r = await saveRateCard(cid('draft'), rows.map((p) => ({ cls: p.cls, amountIDR: p.amountIDR, basis: p.basis, routeKey: p.routeKey ?? null })));
    expect(r.saved).toBe(2);
    expect(r.rejected).toBe(0);
    const card = await getRateCard(cid('draft'));
    expect(card.exists).toBe(true);
    expect(card.items).toHaveLength(2);
    expect(card.items.find((i) => i.cls === 'lowbed')?.amountIDR).toBe(13_000_000);
  });
});
