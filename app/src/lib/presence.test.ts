import { describe, it, expect } from 'vitest';
import { presenceFrom, PRESENCE_ONLINE_WINDOW_MS } from './presence';

const now = new Date('2026-06-08T05:00:00Z'); // 13:00 WITA (UTC+8)

describe('presenceFrom (coarse buckets, WITA day)', () => {
  it('null/undefined/invalid → no presence shown (never claims offline for the never-active)', () => {
    expect(presenceFrom(null, now)).toEqual({ online: false, label: null });
    expect(presenceFrom(undefined, now)).toEqual({ online: false, label: null });
    expect(presenceFrom('not-a-date', now)).toEqual({ online: false, label: null });
  });

  it('within the online window → Active just now (online)', () => {
    expect(presenceFrom(new Date(now.getTime() - 60 * 1000), now)).toEqual({ online: true, label: 'Active just now' });
    expect(presenceFrom(new Date(now.getTime() - PRESENCE_ONLINE_WINDOW_MS), now).online).toBe(true); // exactly the edge
  });

  it('older than the window but same WITA day → Active today', () => {
    expect(presenceFrom(new Date(now.getTime() - 60 * 60 * 1000), now)).toEqual({ online: false, label: 'Active today' });
  });

  it('a previous WITA day → Offline', () => {
    expect(presenceFrom(new Date('2026-06-06T05:00:00Z'), now)).toEqual({ online: false, label: 'Offline' });
  });

  it('WITA midnight boundary: just-before vs just-after are different days → Offline', () => {
    const beforeWitaMidnight = new Date('2026-06-07T15:30:00Z'); // 23:30 WITA Jun 7
    const afterWitaMidnight = new Date('2026-06-07T16:30:00Z'); // 00:30 WITA Jun 8 (1h later)
    expect(presenceFrom(beforeWitaMidnight, afterWitaMidnight).label).toBe('Offline');
  });

  it('future lastSeenAt (device clock skew) clamps to online, never negative/blank', () => {
    expect(presenceFrom(new Date(now.getTime() + 5 * 60 * 1000), now)).toEqual({ online: true, label: 'Active just now' });
  });
});
