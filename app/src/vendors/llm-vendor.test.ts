/**
 * LLM vendor unit tests. Proves the seam contract that mirrors the other vendors:
 * the stub returns null, records no cost, and `resolveLlm` hard-errors instead of
 * silently falling back when LLM_LIVE=true without a NVIDIA key.
 *
 * The "off-enum suggestion / model failure → keyword fallback" behavior lives in
 * `classifyCargoSmart` and is covered in `lib/cargo.test.ts`. A real model round-trip is
 * network-bound, so the resolve contract here is the right unit-test boundary (the Agora
 * vendor can mint a real token offline; an LLM call cannot).
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { resolveLlm } from './llm';
import { setCostSink, type CostEvent } from './cost-meter';

const ENV_KEYS = ['LLM_LIVE', 'NVIDIA_API_KEY', 'NVIDIA_MODEL', 'NVIDIA_BASE_URL', 'LLM_MODEL', 'LLM_BASE_URL'] as const;

describe('llm vendor (P1)', () => {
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

  it('defaults to the stub when LLM_LIVE is unset — suggestCargo returns null (the keyword-fallback floor)', async () => {
    const v = resolveLlm();
    expect(v.constructor.name).toBe('StubLlm');
    expect(await v.suggestCargo('Excavator Komatsu PC300')).toBeNull();
  });

  it('the stub records no vendor cost (no model call is made)', async () => {
    const events: CostEvent[] = [];
    setCostSink((e) => events.push(e));
    await resolveLlm().suggestCargo('pasir');
    expect(events).toHaveLength(0);
  });

  it('hard-errors (no silent stub fallback) when LLM_LIVE=true but NVIDIA_API_KEY is missing', () => {
    process.env.LLM_LIVE = 'true';
    expect(() => resolveLlm()).toThrow(/NVIDIA_API_KEY/);
  });

  it('constructs the LIVE classifier (not the stub) when LLM_LIVE=true and the key is present', () => {
    process.env.LLM_LIVE = 'true';
    process.env.NVIDIA_API_KEY = 'nvapi-test-not-used-no-network-in-this-test';
    const v = resolveLlm();
    // The class is selected, not constructed-and-called: a real suggestCargo is network-bound,
    // so we assert the seam picked the live path rather than the stub (the inverse of the hard-error case).
    expect(v.constructor.name).toBe('LiveLlm');
    expect(typeof v.suggestCargo).toBe('function');
  });
});
