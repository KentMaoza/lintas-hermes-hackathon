import { describe, it, expect } from 'vitest';
import { readMoney, parseToItems } from './index';

describe('readMoney', () => {
  it('keeps rupiah as integers', () => {
    expect(readMoney('Lowbed 13 juta')?.amount).toBe(13_000_000);
    expect(readMoney('per km 12rb')?.amount).toBe(12_000);
    expect(readMoney('3 jt')?.amount).toBe(3_000_000);
  });

  it('thousand separators do not corrupt the amount', () => {
    expect(readMoney('Rp 13.000.000')?.amount).toBe(13_000_000);
  });

  it('reads a range as the low bound + hi, and flags it', () => {
    const m = readMoney('13-15 juta');
    expect(m?.amount).toBe(13_000_000);
    expect(m?.hi).toBe(15_000_000);
    expect(m?.isRange).toBe(true);
  });

  it('detects nego', () => {
    expect(readMoney('Self loader 16 juta nego')?.nego).toBe(true);
  });

  it('returns null when there is no number and no nego', () => {
    expect(readMoney('lowbed tersedia')).toBeNull();
  });
});

describe('parseToItems', () => {
  it('splits a blob into tariff / surcharge / rule', () => {
    const items = parseToItems(
      'Lowbed Makassar–Sorowako 13 juta. Biaya inap 500rb per hari. Minimal order 8 juta.',
    );
    const cats = items.map((i) => i.category);
    expect(cats).toContain('tariff');
    expect(cats).toContain('surcharge');
    expect(cats).toContain('rule');
  });

  it('every parsed amount stays an integer rupiah', () => {
    const items = parseToItems('Tronton 7 juta, trailer 40ft mulai 9 juta, per km 12rb');
    for (const it of items) {
      if (it.amount !== null) expect(Number.isInteger(it.amount)).toBe(true);
    }
  });

  it('links a tariff to a registered fleet unit when the type matches', () => {
    const items = parseToItems('Lowbed 13 juta', [{ id: 'u1', label: 'Lowbed 3-axle' }]);
    const tariff = items.find((i) => i.category === 'tariff');
    expect(tariff?.unitId).toBe('u1');
    expect(tariff?.unitLabel).toBe('Lowbed');
  });
});
