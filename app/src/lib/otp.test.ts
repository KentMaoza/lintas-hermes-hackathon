import { describe, it, expect } from 'vitest';
import { otpRequestBlocked, OTP_COOLDOWN_MS, OTP_WINDOW_MS, OTP_MAX_PER_WINDOW } from './otp';

describe('otpRequestBlocked', () => {
  const now = 1_000_000_000_000;

  it('allows the first request (no prior challenges)', () => {
    expect(otpRequestBlocked([], now)).toEqual({ blocked: false });
  });

  it('blocks within the cooldown window', () => {
    expect(otpRequestBlocked([now - 1_000], now)).toEqual({ blocked: true, reason: 'cooldown' });
  });

  it('allows once past the cooldown and under the cap', () => {
    expect(otpRequestBlocked([now - OTP_COOLDOWN_MS - 1], now)).toEqual({ blocked: false });
  });

  it('blocks at the hourly cap even when spaced past the cooldown', () => {
    // MAX requests, each older than the cooldown but all inside the window.
    const ts = Array.from({ length: OTP_MAX_PER_WINDOW }, (_, i) => now - (i + 2) * OTP_COOLDOWN_MS);
    expect(otpRequestBlocked(ts, now)).toEqual({ blocked: true, reason: 'hourly_cap' });
  });

  it('ignores challenges older than the window', () => {
    expect(otpRequestBlocked([now - OTP_WINDOW_MS - 1], now)).toEqual({ blocked: false });
  });

  it('counts only in-window challenges toward the cap', () => {
    const old = Array.from({ length: OTP_MAX_PER_WINDOW }, () => now - OTP_WINDOW_MS - 1);
    // All old → out of window → first request allowed.
    expect(otpRequestBlocked(old, now)).toEqual({ blocked: false });
  });
});
