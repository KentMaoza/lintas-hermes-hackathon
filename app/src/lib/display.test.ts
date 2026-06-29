import { describe, it, expect } from 'vitest';
import { formatEtaHours, collapseConsecutive } from './display';

describe('formatEtaHours', () => {
  it('returns null for missing / non-finite', () => {
    expect(formatEtaHours(null)).toBeNull();
    expect(formatEtaHours(undefined)).toBeNull();
    expect(formatEtaHours(NaN)).toBeNull();
    expect(formatEtaHours(Infinity)).toBeNull();
  });
  it('treats <=0 as almost arrived', () => {
    expect(formatEtaHours(0)).toBe('almost there');
    expect(formatEtaHours(-3)).toBe('almost there');
  });
  it('renders sub-hour as minutes rounded to 5 (the 0.7 bug)', () => {
    expect(formatEtaHours(0.7)).toBe('±40 minutes left'); // was "±0.7 hours left"
    expect(formatEtaHours(0.5)).toBe('±30 minutes left');
    expect(formatEtaHours(0.25)).toBe('±15 minutes left');
  });
  it('collapses a tiny remainder to almost arrived', () => {
    expect(formatEtaHours(0.01)).toBe('almost there'); // 0.6min → rounds to 0
  });
  it('rounds a near-hour up to 1 hour, never 60 minutes', () => {
    expect(formatEtaHours(0.99)).toBe('±1 hour left');
  });
  it('renders 1–23h as whole hours', () => {
    expect(formatEtaHours(1)).toBe('±1 hours left');
    expect(formatEtaHours(2.3)).toBe('±2 hours left');
    expect(formatEtaHours(23.4)).toBe('±23 hours left');
  });
  it('renders >=24h as whole days', () => {
    expect(formatEtaHours(24)).toBe('±1 days left');
    expect(formatEtaHours(50)).toBe('±2 days left');
  });
});

describe('collapseConsecutive', () => {
  const k = (x: { label: string; min: number }) => `${x.label}|${x.min}`;
  it('drops consecutive duplicates by key', () => {
    const items = [
      { label: 'Latest location · no signal', min: 590 },
      { label: 'Latest location · no signal', min: 590 },
      { label: 'Latest location · no signal', min: 590 },
      { label: 'Stop', min: 497 },
    ];
    expect(collapseConsecutive(items, k)).toEqual([
      { label: 'Latest location · no signal', min: 590 },
      { label: 'Stop', min: 497 },
    ]);
  });
  it('keeps NON-consecutive duplicates (a later separate stop stays)', () => {
    const items = [
      { label: 'Stop', min: 100 },
      { label: 'Latest location', min: 90 },
      { label: 'Stop', min: 80 },
    ];
    expect(collapseConsecutive(items, k)).toHaveLength(3);
  });
  it('is a no-op on an empty list', () => {
    expect(collapseConsecutive([], k)).toEqual([]);
  });
});
