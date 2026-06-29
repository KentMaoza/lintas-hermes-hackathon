/**
 * P3 join-code lookup throttle tests (BUILD-PLAN-GO-LIVE-COMPANION). Proves the pure cap decision and
 * the in-memory per-IP + per-code sliding window that keeps the ~35-bit join code safe (D-DRIVER-3).
 * Deterministic: a fixed `now` is threaded through, so no real clock / no cross-test bleed (test
 * groups use `now` values far more than one window apart).
 */
import { describe, it, expect } from 'vitest';
import {
  joinCodeLookupBlocked,
  throttleJoinCodeLookup,
  clientIp,
  joinThrottleKeyCount,
  JOINCODE_LOOKUP_MAX,
  JOINCODE_LOOKUP_WINDOW_MS,
  MAX_KEYS,
} from './join-throttle';

describe('joinCodeLookupBlocked (pure)', () => {
  const now = 1_000_000;
  it('is not blocked below the cap', () => {
    expect(joinCodeLookupBlocked(Array.from({ length: JOINCODE_LOOKUP_MAX - 1 }, () => now), now)).toBe(false);
  });
  it('is blocked at the cap', () => {
    expect(joinCodeLookupBlocked(Array.from({ length: JOINCODE_LOOKUP_MAX }, () => now), now)).toBe(true);
  });
  it('ignores timestamps outside the window', () => {
    const old = now - JOINCODE_LOOKUP_WINDOW_MS - 1;
    expect(joinCodeLookupBlocked(Array.from({ length: JOINCODE_LOOKUP_MAX + 5 }, () => old), now)).toBe(false);
  });
});

describe('throttleJoinCodeLookup (in-memory, per-IP + per-code)', () => {
  it('blocks one IP after the cap (even across distinct codes), then frees after the window', () => {
    const ip = '203.0.113.7';
    let now = 5_000_000;
    // Same IP, distinct codes — none individually code-capped, but the IP accrues to the cap.
    for (let i = 0; i < JOINCODE_LOOKUP_MAX; i++) expect(throttleJoinCodeLookup(ip, `AAA-100${i}`, now)).toBe(false);
    expect(throttleJoinCodeLookup(ip, 'AAA-9999', now)).toBe(true); // IP cap hit
    now += JOINCODE_LOOKUP_WINDOW_MS + 1; // window slides past all prior hits
    expect(throttleJoinCodeLookup(ip, 'AAA-9999', now)).toBe(false);
  });

  it('blocks a single code hammered from many IPs (per-code cap)', () => {
    const code = 'BBB-2222';
    const now = 7_000_000; // far from the previous group's window
    for (let i = 0; i < JOINCODE_LOOKUP_MAX; i++) expect(throttleJoinCodeLookup(`10.0.0.${i}`, code, now)).toBe(false);
    expect(throttleJoinCodeLookup('10.0.0.250', code, now)).toBe(true); // code cap hit despite a fresh IP
  });
});

describe('clientIp', () => {
  it('takes the first hop of x-forwarded-for', () => {
    expect(clientIp(new Headers({ 'x-forwarded-for': '1.2.3.4, 5.6.7.8' }))).toBe('1.2.3.4');
  });
  it('falls back to x-real-ip, else null', () => {
    expect(clientIp(new Headers({ 'x-real-ip': '9.9.9.9' }))).toBe('9.9.9.9');
    expect(clientIp(new Headers())).toBeNull();
  });
});

describe('memory is hard-bounded under a unique-key flood (no unbounded growth / OOM)', () => {
  it('keeps the tracked-key map at/under MAX_KEYS even when far more unique keys are seen', () => {
    // A flood of UNIQUE ip+code pairs (cf. spoofed X-Forwarded-For) — the case a stale-only prune
    // missed. Each call records 2 keys (ip + code), so this requests ~MAX_KEYS+2000 distinct keys.
    const now = 50_000_000; // far from the other groups' windows
    const overflow = 1000;
    for (let i = 0; i < MAX_KEYS / 2 + overflow; i++) {
      throttleJoinCodeLookup(`flood-ip-${i}`, `flood-code-${i}`, now);
    }
    expect(joinThrottleKeyCount()).toBeLessThanOrEqual(MAX_KEYS);
  });
});
