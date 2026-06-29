import type { MapsVendor, LatLng, RouteResult } from './types';
import { recordCost } from './cost-meter';
import { haversineKm } from '@/lib/geo';
import { logger } from '@/lib/log';

const mlog = logger('maps');
const OSRM_TIMEOUT_MS = 5_000;

/**
 * Haversine × 1.4 road-factor stub — same heuristic the consumer mock uses.
 * Used in dev (MAPS_LIVE unset) and as a graceful fallback when the OSRM call
 * fails or times out.
 */
class StubMaps implements MapsVendor {
  async route(origin: LatLng, dest: LatLng, ref?: string): Promise<RouteResult> {
    const distanceKm = Math.round(haversineKm(origin, dest) * 1.4);
    recordCost({ vendor: 'maps', op: 'route', costRupiah: 0, ref });
    return {
      distanceKm,
      durationHours: Math.round((distanceKm / 45) * 10) / 10,
      provider: 'stub',
    };
  }
}

const stub = new StubMaps();

/**
 * OSRM demo server (free, no API key — project-osrm.org/route/v1/driving).
 * Suitable for the pilot; swap for a paid provider (GraphHopper, HERE, Valhalla)
 * behind this same MapsVendor seam at scale without touching callers.
 *
 * - Coordinates are lng,lat order (OSRM convention — reversed from LatLng).
 * - 5-second AbortController timeout.
 * - Any error (timeout, network, no route) falls back to the haversine stub so a
 *   routing hiccup never blocks order creation.
 */
class LiveMaps implements MapsVendor {
  async route(origin: LatLng, dest: LatLng, ref?: string): Promise<RouteResult> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), OSRM_TIMEOUT_MS);
    try {
      // OSRM uses lng,lat — note the swapped order vs the LatLng interface.
      const url =
        `https://router.project-osrm.org/route/v1/driving/` +
        `${origin.lng},${origin.lat};${dest.lng},${dest.lat}?overview=false`;
      const res = await fetch(url, { signal: ctrl.signal });
      if (!res.ok) throw new Error(`osrm_http_${res.status}`);
      const data = (await res.json()) as {
        code: string;
        routes: Array<{ distance: number; duration: number }>;
      };
      const [route] = data.routes;
      if (data.code !== 'Ok' || !route) throw new Error('osrm_no_route');
      const distanceKm = Math.max(1, Math.round(route.distance / 1000));
      const durationHours = Math.round((route.duration / 3600) * 10) / 10;
      recordCost({ vendor: 'maps', op: 'route', costRupiah: 0, ref }); // OSRM is free
      return { distanceKm, durationHours, provider: 'osrm' };
    } catch (e) {
      mlog.warn({ ref, err: e instanceof Error ? e.message : 'unknown' }, 'maps OSRM error — falling back to stub');
      return stub.route(origin, dest, ref);
    } finally {
      clearTimeout(timer);
    }
  }
}

/**
 * Resolve the maps vendor. Off by default (stub) so no external calls are made
 * in dev or test. Flip `MAPS_LIVE=true` at deploy to use OSRM routing.
 * Unlike the WhatsApp/Agora vendors, LiveMaps needs no secret cred — it's a
 * free community endpoint, so there is no hard-error-on-missing-key guard.
 */
function resolveMaps(): MapsVendor {
  return process.env.MAPS_LIVE === 'true' ? new LiveMaps() : stub;
}

export const maps: MapsVendor = resolveMaps();
