/**
 * Geocode vendor unit tests (BUILD-PLAN-MAP-PICKER.md, Wave 1). Mirrors maps.test.ts:
 * stub (GEOCODE_LIVE unset), LiveGeocode Nominatim happy path, and every error → graceful
 * degrade ([] for search, null for reverse). Each test resets modules so the singleton
 * picks up the env change.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { CostEvent } from './cost-meter';

const ENV_KEY = 'GEOCODE_LIVE';

function resetEnv(saved: string | undefined) {
  if (saved === undefined) delete process.env[ENV_KEY];
  else process.env[ENV_KEY] = saved;
}

describe('geocode vendor — stub (GEOCODE_LIVE unset)', () => {
  let saved: string | undefined;
  beforeEach(() => { saved = process.env[ENV_KEY]; delete process.env[ENV_KEY]; vi.resetModules(); });
  afterEach(() => { resetEnv(saved); vi.unstubAllGlobals(); vi.resetModules(); });

  it('search echoes the query as a deterministic dev result', async () => {
    const { geocode } = await import('./geocode');
    const out = await geocode.search('Pelabuhan Semayang');
    expect(out).toHaveLength(1);
    expect(out[0]!.primary).toBe('Pelabuhan Semayang');
    expect(Number.isFinite(out[0]!.lat)).toBe(true);
    expect(Number.isFinite(out[0]!.lng)).toBe(true);
  });

  it('search returns [] for a too-short query', async () => {
    const { geocode } = await import('./geocode');
    expect(await geocode.search('a')).toEqual([]);
  });

  it('reverse echoes the coordinate as a deterministic dev address', async () => {
    const { geocode } = await import('./geocode');
    const place = await geocode.reverse(-1.27, 116.83);
    expect(place).not.toBeNull();
    expect(place!.lat).toBe(-1.27);
    expect(place!.lng).toBe(116.83);
  });

  it('records a geocode cost event', async () => {
    const events: CostEvent[] = [];
    const { geocode } = await import('./geocode');
    const { setCostSink } = await import('./cost-meter');
    setCostSink((e) => events.push(e));
    await geocode.search('Balikpapan');
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ vendor: 'geocode', op: 'search', costRupiah: 0 });
  });
});

describe('geocode vendor — LiveGeocode (GEOCODE_LIVE=true)', () => {
  let saved: string | undefined;
  beforeEach(() => { saved = process.env[ENV_KEY]; process.env[ENV_KEY] = 'true'; vi.resetModules(); });
  afterEach(() => { resetEnv(saved); vi.unstubAllGlobals(); vi.resetModules(); });

  it('search maps Nominatim rows into two-line places (and drops the trailing country)', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve([
        { lat: '-1.2700', lon: '116.8300', name: 'Pelabuhan Semayang', display_name: 'Pelabuhan Semayang, Balikpapan, Kalimantan Timur, Indonesia' },
      ]),
    }));
    const { geocode } = await import('./geocode');
    const out = await geocode.search('semayang');
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ lat: -1.27, lng: 116.83, primary: 'Pelabuhan Semayang' });
    expect(out[0]!.secondary).toBe('Balikpapan, Kalimantan Timur');
    expect(out[0]!.secondary).not.toMatch(/indonesia/i);
  });

  it('sends a descriptive User-Agent header (Nominatim policy)', async () => {
    const mockFetch = vi.fn().mockResolvedValueOnce({ ok: true, json: () => Promise.resolve([]) });
    vi.stubGlobal('fetch', mockFetch);
    const { geocode } = await import('./geocode');
    await geocode.search('balikpapan');
    const init = (mockFetch.mock.calls[0] as [string, RequestInit])[1];
    expect((init.headers as Record<string, string>)['User-Agent']).toMatch(/Lintas/i);
  });

  it('search returns [] on a non-ok HTTP status', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce({ ok: false, status: 429 }));
    const { geocode } = await import('./geocode');
    expect(await geocode.search('semayang')).toEqual([]);
  });

  it('search returns [] on a network error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValueOnce(new Error('network_down')));
    const { geocode } = await import('./geocode');
    expect(await geocode.search('semayang')).toEqual([]);
  });

  it('search returns [] on a request timeout (AbortError)', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementationOnce(
      () => new Promise<never>((_, reject) =>
        setTimeout(() => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })), 10),
      ),
    ));
    const { geocode } = await import('./geocode');
    expect(await geocode.search('semayang')).toEqual([]);
  });

  it('reverse returns a place on success', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({ name: 'Jalan Mulawarman', display_name: 'Jalan Mulawarman, Balikpapan, Kalimantan Timur, Indonesia' }),
    }));
    const { geocode } = await import('./geocode');
    const place = await geocode.reverse(-1.27, 116.83);
    expect(place).toMatchObject({ lat: -1.27, lng: 116.83, primary: 'Jalan Mulawarman' });
  });

  it('reverse returns null when Nominatim reports an error / no address', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({ error: 'Unable to geocode' }),
    }));
    const { geocode } = await import('./geocode');
    expect(await geocode.reverse(-1.27, 116.83)).toBeNull();
  });

  it('reverse returns null on a network error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValueOnce(new Error('network_down')));
    const { geocode } = await import('./geocode');
    expect(await geocode.reverse(-1.27, 116.83)).toBeNull();
  });
});
