import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { setCostSink, type CostEvent } from './cost-meter';

const ENV_KEYS = ['NVIDIA_LIVE', 'NVIDIA_API_KEY', 'NVIDIA_MODEL', 'NVIDIA_BASE_URL'] as const;

describe('nvidia vendor', () => {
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

  it('defaults to a deterministic Nemotron stub when NVIDIA_LIVE is unset', async () => {
    const { resolveNvidia } = await import('./nvidia');
    const v = resolveNvidia();
    const out = await v.reason({
      orderId: 'ord_demo',
      routeLabel: 'Balikpapan -> Samarinda',
      carriers: [{ carrierId: 'car_1', name: 'PT Bumi Curah', reliability: 97, availableTrucks: 2, priceLabel: 'Rp 6.900.000' }],
    });
    expect(v.constructor.name).toBe('StubNvidia');
    expect(out).toMatchObject({ provider: 'stub', model: 'nemotron-stub', risk: 'low' });
    expect(out.summary).toMatch(/Hermes/i);
  });

  it('hard-errors when NVIDIA_LIVE=true but credentials or model are missing', async () => {
    process.env.NVIDIA_LIVE = 'true';
    const { resolveNvidia } = await import('./nvidia');
    expect(() => resolveNvidia()).toThrow(/NVIDIA_API_KEY, NVIDIA_MODEL/);
  });

  it('calls the OpenAI-compatible NVIDIA endpoint, parses JSON, and meters cost', async () => {
    process.env.NVIDIA_LIVE = 'true';
    process.env.NVIDIA_API_KEY = 'nvapi-test-secret';
    process.env.NVIDIA_MODEL = 'nvidia/nemotron-3-ultra-550b-a55b';
    const events: CostEvent[] = [];
    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({
        choices: [{
          message: {
            content: JSON.stringify({
              summary: 'Carrier has enough verified fleet and a clean route window.',
              recommendation: 'Proceed with the top carrier and keep payout manual.',
              risk: 'medium',
            }),
          },
        }],
      }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const { setCostSink: setSink } = await import('./cost-meter');
    setSink((e) => events.push(e));
    const { resolveNvidia } = await import('./nvidia');

    const out = await resolveNvidia().reason({
      orderId: 'ord_demo',
      routeLabel: 'Balikpapan -> Samarinda',
      carriers: [{ carrierId: 'car_1', name: 'PT Bumi Curah', reliability: 97, availableTrucks: 2, priceLabel: 'Rp 6.900.000' }],
    });

    expect(out).toMatchObject({
      provider: 'nvidia',
      model: 'nvidia/nemotron-3-ultra-550b-a55b',
      risk: 'medium',
    });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://integrate.api.nvidia.com/v1/chat/completions');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer nvapi-test-secret');
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ vendor: 'nvidia', op: 'reason', ref: 'ord_demo' });
  });
});
