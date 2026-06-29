import { describe, it, expect } from 'vitest';
import { haversineKm, mapsLink } from './geo';

describe('haversineKm', () => {
  it('is ~0 for the same point and grows with separation', () => {
    const a = { lat: -1.27, lng: 116.8 }; // Balikpapan
    const b = { lat: -0.5, lng: 117.15 }; // Samarinda
    expect(haversineKm(a, a)).toBeCloseTo(0, 5);
    expect(haversineKm(a, b)).toBeGreaterThan(50); // ~93 km straight line
    expect(haversineKm(a, b)).toBeLessThan(150);
  });
});

describe('mapsLink', () => {
  it('builds a maps URL containing the coordinates', () => {
    const url = mapsLink(-1.27, 116.8);
    expect(url).toContain('-1.27');
    expect(url).toContain('116.8');
    expect(url!.startsWith('https://')).toBe(true);
  });
  it('returns null for a missing or invalid fix (so the UI renders the note alone)', () => {
    expect(mapsLink(null, 116.8)).toBeNull();
    expect(mapsLink(-1.27, null)).toBeNull();
    expect(mapsLink(undefined, undefined)).toBeNull();
    expect(mapsLink(Number.NaN, 116.8)).toBeNull();
  });
});
