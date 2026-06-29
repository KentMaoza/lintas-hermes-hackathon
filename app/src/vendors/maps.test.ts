/**
 * Wave 5 — maps vendor unit tests.
 * Covers: stub (MAPS_LIVE unset), LiveMaps OSRM happy path, OSRM error → stub
 * fallback, timeout → stub fallback, and correct lng,lat coordinate order.
 *
 * Each test must `vi.resetModules()` before a dynamic import so the singleton
 * picks up the env-var change rather than returning the cached module.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { CostEvent } from './cost-meter';

const ENV_KEY = 'MAPS_LIVE';

function resetEnv(saved: string | undefined) {
  if (saved === undefined) delete process.env[ENV_KEY];
  else process.env[ENV_KEY] = saved;
}

describe('maps vendor — stub (MAPS_LIVE unset)', () => {
  let saved: string | undefined;
  beforeEach(() => { saved = process.env[ENV_KEY]; delete process.env[ENV_KEY]; vi.resetModules(); });
  afterEach(() => { resetEnv(saved); vi.unstubAllGlobals(); vi.resetModules(); });

  it('returns a haversine×1.4 estimate with provider=stub', async () => {
    const { maps } = await import('./maps');
    const result = await maps.route({ lat: -1.27, lng: 116.83 }, { lat: -0.5, lng: 117.15 });
    expect(result.provider).toBe('stub');
    expect(result.distanceKm).toBeGreaterThan(0);
    expect(result.durationHours).toBeGreaterThan(0);
  });

  it('records a maps cost event', async () => {
    const events: CostEvent[] = [];
    // Import maps first so its `cost-meter` instance is cached, then grab setCostSink
    // from the same fresh instance (vi.resetModules() means the top-level import is stale).
    const { maps } = await import('./maps');
    const { setCostSink: setSink } = await import('./cost-meter');
    setSink((e) => events.push(e));
    await maps.route({ lat: -1.27, lng: 116.83 }, { lat: -0.5, lng: 117.15 });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ vendor: 'maps', op: 'route' });
  });
});

describe('maps vendor — LiveMaps (MAPS_LIVE=true)', () => {
  let saved: string | undefined;
  beforeEach(() => { saved = process.env[ENV_KEY]; process.env[ENV_KEY] = 'true'; vi.resetModules(); });
  afterEach(() => { resetEnv(saved); vi.unstubAllGlobals(); vi.resetModules(); });

  it('returns OSRM route on success with provider=osrm', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({ code: 'Ok', routes: [{ distance: 123000, duration: 7200 }] }),
    }));
    const { maps } = await import('./maps');
    const result = await maps.route({ lat: -1.27, lng: 116.83 }, { lat: -0.5, lng: 117.15 });
    expect(result.provider).toBe('osrm');
    expect(result.distanceKm).toBe(123); // Math.round(123000/1000)
    expect(result.durationHours).toBe(2); // Math.round((7200/3600)*10)/10
  });

  it('uses lng,lat coordinate order (not lat,lng) in the OSRM URL', async () => {
    const mockFetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({ code: 'Ok', routes: [{ distance: 50000, duration: 3600 }] }),
    });
    vi.stubGlobal('fetch', mockFetch);
    const { maps } = await import('./maps');
    const origin = { lat: -1.27, lng: 116.83 };
    const dest   = { lat: -0.50, lng: 117.15 };
    await maps.route(origin, dest);
    const url = (mockFetch.mock.calls[0] as [string])[0];
    // OSRM expects lng,lat — "116.83,-1.27" not "-1.27,116.83"
    expect(url).toContain(`${origin.lng},${origin.lat}`);
    expect(url).toContain(`${dest.lng},${dest.lat}`);
    expect(url).not.toContain(`${origin.lat},${origin.lng}`); // wrong order absent
  });

  it('falls back to stub when OSRM returns a non-ok HTTP status', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce({ ok: false, status: 503 }));
    const { maps } = await import('./maps');
    const result = await maps.route({ lat: -1.27, lng: 116.83 }, { lat: -0.5, lng: 117.15 });
    expect(result.provider).toBe('stub');
  });

  it('falls back to stub when OSRM returns code !== "Ok"', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({ code: 'NoRoute', routes: [] }),
    }));
    const { maps } = await import('./maps');
    const result = await maps.route({ lat: -1.27, lng: 116.83 }, { lat: -0.5, lng: 117.15 });
    expect(result.provider).toBe('stub');
  });

  it('falls back to stub on network error (fetch throws)', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValueOnce(new Error('network_down')));
    const { maps } = await import('./maps');
    const result = await maps.route({ lat: -1.27, lng: 116.83 }, { lat: -0.5, lng: 117.15 });
    expect(result.provider).toBe('stub');
  });

  it('falls back to stub on request timeout (AbortError)', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementationOnce(
      () => new Promise<never>((_, reject) =>
        setTimeout(() => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })), 10),
      ),
    ));
    const { maps } = await import('./maps');
    const result = await maps.route({ lat: -1.27, lng: 116.83 }, { lat: -0.5, lng: 117.15 });
    expect(result.provider).toBe('stub');
  });

  it('clamps distanceKm to at least 1 even when OSRM reports < 1 km', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({ code: 'Ok', routes: [{ distance: 400, duration: 60 }] }),
    }));
    const { maps } = await import('./maps');
    const result = await maps.route({ lat: -1.27, lng: 116.83 }, { lat: -1.268, lng: 116.831 });
    expect(result.distanceKm).toBeGreaterThanOrEqual(1);
  });
});
