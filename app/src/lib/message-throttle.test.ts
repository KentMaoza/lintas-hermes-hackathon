/**
 * Driver chat send throttle tests (BUILD-PLAN-SUPIR-CHAT Wave 0 / D-SUPIR-4a). Proves the pure cap
 * decision, the per-(ip,code) rate cap + per-code flood ceiling (incl. the lockout-resistance
 * property the two-key design exists for), window expiry, and the hard LRU memory bound (regression
 * for the rev-33 unique-key-flood class). Deterministic: a fixed `now` is threaded through; test
 * groups use `now` values far more than one window apart so the shared limiter state never bleeds.
 */
import { describe, it, expect } from 'vitest';
import {
  messageSendBlocked,
  throttleMessageSend,
  messageThrottleKeyCount,
  MESSAGE_SEND_MAX_PER_PAIR,
  MESSAGE_SEND_MAX_PER_CODE,
  MESSAGE_SEND_WINDOW_MS,
  MESSAGE_MAX_KEYS,
} from './message-throttle';

describe('messageSendBlocked (pure)', () => {
  const now = 1_000_000;
  it('is not blocked below the cap', () => {
    expect(messageSendBlocked(Array.from({ length: MESSAGE_SEND_MAX_PER_PAIR - 1 }, () => now), now)).toBe(false);
  });
  it('is blocked at the cap', () => {
    expect(messageSendBlocked(Array.from({ length: MESSAGE_SEND_MAX_PER_PAIR }, () => now), now)).toBe(true);
  });
  it('ignores timestamps outside the window', () => {
    const old = now - MESSAGE_SEND_WINDOW_MS - 1;
    expect(messageSendBlocked(Array.from({ length: MESSAGE_SEND_MAX_PER_PAIR + 5 }, () => old), now)).toBe(false);
  });
});

describe('throttleMessageSend (in-memory, per-(ip,code) + per-code)', () => {
  it('allows the pair cap, blocks the cap+1-th send, then frees after the window', () => {
    const ip = '203.0.113.7';
    const code = 'SUPIRAAA01';
    let now = 5_000_000;
    for (let i = 0; i < MESSAGE_SEND_MAX_PER_PAIR; i++) expect(throttleMessageSend(ip, code, now)).toBe(false);
    expect(throttleMessageSend(ip, code, now)).toBe(true); // pair cap hit
    now += MESSAGE_SEND_WINDOW_MS + 1; // window slides past all prior sends
    expect(throttleMessageSend(ip, code, now)).toBe(false);
  });

  it('an attacker hammering the code from another IP cannot lock the legit driver out', () => {
    // The reason the rate cap is keyed (ip,code) and not code alone: the code is a bearer
    // credential, so a remote flood on a LEAKED code must not become a DoS on the real driver.
    // The flood here far exceeds the per-code ceiling — pair-blocked attempts must NOT accrue it.
    const code = 'SUPIRBBB02';
    const now = 9_000_000; // far from the previous group's window
    for (let i = 0; i < MESSAGE_SEND_MAX_PER_CODE + 20; i++) throttleMessageSend('198.51.100.66', code, now); // attacker, pair-capped at 20
    expect(throttleMessageSend('10.0.0.9', code, now)).toBe(false); // the driver's own budgets are untouched
  });

  it('the per-code flood ceiling bounds total writes even under IP rotation', () => {
    const code = 'SUPIRCCC03';
    const now = 13_000_000; // far from the previous groups' windows
    // Rotate IPs so no (ip,code) pair ever reaches its cap — only the code key accrues.
    for (let i = 0; i < MESSAGE_SEND_MAX_PER_CODE; i++) {
      expect(throttleMessageSend(`172.16.${Math.floor(i / 250)}.${i % 250}`, code, now)).toBe(false);
    }
    expect(throttleMessageSend('172.16.99.99', code, now)).toBe(true); // code ceiling hit despite a fresh IP
  });
});

describe('memory is hard-bounded under a unique-key flood (no unbounded growth / OOM)', () => {
  it('keeps the tracked-key map at/under MESSAGE_MAX_KEYS even when far more unique keys are seen', () => {
    // A flood of UNIQUE ip+code pairs (cf. spoofed X-Forwarded-For) — each call records 2 keys
    // (pair + code), so this requests ~MESSAGE_MAX_KEYS+2000 distinct keys.
    const now = 50_000_000; // far from the other groups' windows
    const overflow = 1000;
    for (let i = 0; i < MESSAGE_MAX_KEYS / 2 + overflow; i++) {
      throttleMessageSend(`flood-ip-${i}`, `flood-code-${i}`, now);
    }
    expect(messageThrottleKeyCount()).toBeLessThanOrEqual(MESSAGE_MAX_KEYS);
  });
});
