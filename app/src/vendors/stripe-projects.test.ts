import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { setCostSink, type CostEvent } from './cost-meter';

const ENV_KEYS = ['STRIPE_PROJECTS_LIVE', 'STRIPE_SECRET_KEY', 'STRIPE_PROJECTS_API_URL'] as const;

describe('stripe projects vendor', () => {
  let saved: Record<string, string | undefined>;

  beforeEach(() => {
    saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
    for (const k of ENV_KEYS) delete process.env[k];
    vi.resetModules();
  });

  afterEach(() => {
    for (const k of ENV_KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
    setCostSink((e) => void e);
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('defaults to a stubbed capped procurement approval', async () => {
    const events: CostEvent[] = [];
    const { setCostSink: setSink } = await import('./cost-meter');
    setSink((e) => events.push(e));
    const { resolveStripeProjects } = await import('./stripe-projects');
    const out = await resolveStripeProjects().requestProcurement({
      provider: 'nvidia',
      purpose: 'reason about one freight order',
      amountRupiah: 12_000,
      budgetLimitRupiah: 20_000,
      ref: 'ord_demo',
    });

    expect(out).toMatchObject({ provider: 'stub', status: 'approved' });
    expect(out.providerRef).toMatch(/^stripe_stub_/);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ vendor: 'stripe', op: 'procure:nvidia', costRupiah: 12_000, ref: 'ord_demo' });
  });

  it('rejects spend above the approved cap before any provider call', async () => {
    const { resolveStripeProjects } = await import('./stripe-projects');
    await expect(resolveStripeProjects().requestProcurement({
      provider: 'nvidia',
      purpose: 'too much spend',
      amountRupiah: 25_000,
      budgetLimitRupiah: 20_000,
      ref: 'ord_demo',
    })).rejects.toThrow(/budget_exceeded/);
  });

  it('rejects providers outside the sidecar allowlist', async () => {
    const { resolveStripeProjects } = await import('./stripe-projects');
    await expect(resolveStripeProjects().requestProcurement({
      provider: 'unlisted_provider',
      purpose: 'must not touch settlement',
      amountRupiah: 1_000,
      budgetLimitRupiah: 20_000,
    })).rejects.toThrow(/provider_not_allowed/);
  });

  it('hard-errors when live mode is enabled without all Stripe Projects settings', async () => {
    process.env.STRIPE_PROJECTS_LIVE = 'true';
    const { resolveStripeProjects } = await import('./stripe-projects');
    expect(() => resolveStripeProjects()).toThrow(/STRIPE_SECRET_KEY, STRIPE_PROJECTS_API_URL/);
  });

  it('does not leak the Stripe secret when a live request fails', async () => {
    process.env.STRIPE_PROJECTS_LIVE = 'true';
    process.env.STRIPE_SECRET_KEY = 'sk_test_should_not_leak';
    process.env.STRIPE_PROJECTS_API_URL = 'https://stripe.invalid/projects/procure';
    vi.stubGlobal('fetch', vi.fn().mockRejectedValueOnce(new Error('network includes sk_test_should_not_leak')));
    const { resolveStripeProjects } = await import('./stripe-projects');
    await expect(resolveStripeProjects().requestProcurement({
      provider: 'nvidia',
      purpose: 'reason about one freight order',
      amountRupiah: 1_000,
      budgetLimitRupiah: 20_000,
      ref: 'ord_demo',
    })).rejects.not.toThrow(/sk_test_should_not_leak/);
  });
});
