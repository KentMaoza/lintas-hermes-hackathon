/**
 * V1 voice-vendor unit tests (BUILD-PLAN-VOICE-CALLING §8). Proves the seam contract that
 * mirrors the WhatsApp vendor: the stub mints a deterministic token + records cost; `resolveVoice`
 * hard-errors (never silently falls back) when AGORA_LIVE=true with a missing cred; and the live
 * minter, given both creds, produces a real (non-stub) token from the App ID + App Certificate.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { resolveVoice, VOICE_TOKEN_TTL_SEC } from './voice';
import { setCostSink, type CostEvent } from './cost-meter';

const ENV_KEYS = ['AGORA_LIVE', 'AGORA_APP_ID', 'AGORA_APP_CERTIFICATE'] as const;

describe('voice vendor (V1)', () => {
  let saved: Record<string, string | undefined>;

  beforeEach(() => {
    saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
    for (const k of ENV_KEYS) delete process.env[k];
  });
  afterEach(() => {
    for (const k of ENV_KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
    setCostSink((e) => void e); // reset to a no-op so a captured sink can't leak across tests
  });

  it('defaults to the stub when AGORA_LIVE is unset — a deterministic, non-secret fake token', () => {
    const v = resolveVoice();
    expect(v.appId).toBe('stub-app-id');
    expect(v.mintToken('thr_abc', 1).token).toBe('stub-token-thr_abc');
    // distinct channel → distinct token (channel-scoped)
    expect(v.mintToken('thr_xyz', 2).token).toBe('stub-token-thr_xyz');
  });

  it('records a voice cost event when a token is minted', () => {
    const events: CostEvent[] = [];
    setCostSink((e) => events.push(e));
    resolveVoice().mintToken('thr_cost', 1);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ vendor: 'voice', op: 'mintToken', ref: 'thr_cost' });
  });

  it('hard-errors (no silent stub fallback) when AGORA_LIVE=true but creds are missing', () => {
    process.env.AGORA_LIVE = 'true';
    expect(() => resolveVoice()).toThrow(/AGORA_APP_ID, AGORA_APP_CERTIFICATE/);

    process.env.AGORA_APP_ID = 'app-id-only';
    expect(() => resolveVoice()).toThrow(/AGORA_APP_CERTIFICATE/);
    expect(() => resolveVoice()).not.toThrow(/AGORA_APP_ID,/); // the present one isn't reported missing
  });

  it('mints a real, non-stub token from the App ID + Certificate when fully configured (live)', () => {
    process.env.AGORA_LIVE = 'true';
    process.env.AGORA_APP_ID = '0123456789abcdef0123456789abcdef'; // 32-hex placeholder, like a real App ID
    process.env.AGORA_APP_CERTIFICATE = 'fedcba9876543210fedcba9876543210';
    const v = resolveVoice();
    expect(v.appId).toBe(process.env.AGORA_APP_ID);
    const { token } = v.mintToken('thr_live', 1);
    // Agora RTC tokens start with the version tag "007"; never the stub shape.
    expect(token.startsWith('007')).toBe(true);
    expect(token).not.toMatch(/^stub-token-/);
    // Different uid on the same channel → a different token (per-participant scope).
    expect(v.mintToken('thr_live', 2).token).not.toBe(token);
  });

  it('exposes a generous default token TTL (re-join after a drop)', () => {
    expect(VOICE_TOKEN_TTL_SEC).toBeGreaterThanOrEqual(600);
  });
});
