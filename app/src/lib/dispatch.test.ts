import { describe, it, expect } from 'vitest';
import {
  driverJoinPath, driverJoinUrl, waMeLink, buildDriverJobMessage, ACTIVE_SHIPMENT_STATES,
} from './dispatch';

describe('driver join links', () => {
  it('builds the relative path', () => {
    expect(driverJoinPath('K7P-2QXM')).toBe('/supir/K7P-2QXM');
  });
  it('url-encodes the code', () => {
    expect(driverJoinPath('a b/c')).toBe('/supir/a%20b%2Fc');
  });
  it('absolute url trims a trailing slash on the base', () => {
    expect(driverJoinUrl('ABC', 'https://lintas.id/')).toBe('https://lintas.id/supir/ABC');
    expect(driverJoinUrl('ABC', 'https://lintas.id')).toBe('https://lintas.id/supir/ABC');
  });
  it('falls back to a relative path when no base is configured', () => {
    expect(driverJoinUrl('ABC', '')).toBe('/supir/ABC');
    expect(driverJoinUrl('ABC', null)).toBe('/supir/ABC');
  });
});

describe('waMeLink', () => {
  it('normalizes 08… to 62…, drops the +', () => {
    expect(waMeLink('0811-2222-3333')).toBe('https://wa.me/6281122223333');
  });
  it('keeps an already-+62 number', () => {
    expect(waMeLink('+6281122223333')).toBe('https://wa.me/6281122223333');
  });
  it('encodes prefilled text', () => {
    expect(waMeLink('081122223333', 'Hello world')).toBe('https://wa.me/6281122223333?text=Hello%20world');
  });
  it('returns null for missing/implausible numbers', () => {
    expect(waMeLink(null)).toBeNull();
    expect(waMeLink('')).toBeNull();
    expect(waMeLink('123')).toBeNull();
  });
});

describe('buildDriverJobMessage', () => {
  const base = {
    driverName: 'Budi',
    carrierName: 'PT Maju',
    joinUrl: 'https://lintas.id/supir/ABC',
    job: { originKota: 'Balikpapan', destKota: 'Samarinda', cargoDesc: 'Excavator', weightTon: 30, truckType: 'lowbed', truckPlate: 'KT 1234 AB' },
  };
  it('includes greeting, carrier, route, cargo, unit, and the link', () => {
    const m = buildDriverJobMessage(base);
    expect(m).toContain('Hi Budi');
    expect(m).toContain('PT Maju');
    expect(m).toContain('Balikpapan → Samarinda');
    expect(m).toContain('Excavator · 30 ton');
    expect(m).toContain('lowbed KT 1234 AB');
    expect(m).toContain('https://lintas.id/supir/ABC');
  });
  it('degrades gracefully with no driver name and no unit', () => {
    const m = buildDriverJobMessage({ ...base, driverName: null, job: { ...base.job, truckType: null, truckPlate: null } });
    expect(m.startsWith('Hi, you have a new task')).toBe(true);
    expect(m).not.toContain('Unit:');
  });
  it('never leaks a price or customer contact', () => {
    const m = buildDriverJobMessage(base);
    expect(m).not.toMatch(/Rp|harga|13\.000\.000/i);
  });
});

describe('ACTIVE_SHIPMENT_STATES', () => {
  it('is the pre-delivered set (delivered is terminal, not active)', () => {
    expect([...ACTIVE_SHIPMENT_STATES]).toEqual(['assigned', 'loading', 'in_transit']);
    expect(ACTIVE_SHIPMENT_STATES).not.toContain('delivered');
  });
});
