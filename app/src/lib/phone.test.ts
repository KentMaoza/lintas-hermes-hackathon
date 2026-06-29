import { describe, it, expect } from 'vitest';
import { normalizePhone } from './phone';

// Regression: ISSUE-002 — the login "Ship code" button enabled on an invalid phone
// (e.g. "12"), letting an obviously-bad number submit. The button now gates on
// normalizePhone(phone) !== null, so these cases pin down that predicate.
// Found by /qa on 2026-06-01. Report: .gstack/qa-reports/qa-report-localhost-2026-06-01.md
describe('normalizePhone', () => {
  it('normalizes a 0-prefixed Indonesian mobile to +62', () => {
    expect(normalizePhone('081234567890')).toBe('+6281234567890');
  });

  it('strips separators (dashes/spaces) before normalizing', () => {
    expect(normalizePhone('0811-0000-0001')).toBe('+6281100000001');
    expect(normalizePhone('0812 3456 7890')).toBe('+6281234567890');
  });

  it('accepts an already +62-prefixed number', () => {
    expect(normalizePhone('+6281234567890')).toBe('+6281234567890');
  });

  it('rejects a too-short number (the ISSUE-002 case)', () => {
    expect(normalizePhone('12')).toBeNull();
  });

  it('rejects empty / non-numeric input', () => {
    expect(normalizePhone('')).toBeNull();
    expect(normalizePhone('abcdef')).toBeNull();
  });

  it('rejects a non-Indonesian prefix', () => {
    expect(normalizePhone('1234567890')).toBeNull();
  });

  it('rejects an implausibly long number', () => {
    expect(normalizePhone('0812345678901234567')).toBeNull();
  });
});
