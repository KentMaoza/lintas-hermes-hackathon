import type { GeocodeVendor, GeocodePlace } from './types';
import { recordCost } from './cost-meter';
import { logger } from '@/lib/log';
import { SITE_URL } from '@/lib/site';

/**
 * Geocoding vendor (BUILD-PLAN-MAP-PICKER.md, Wave 1). Mirrors the maps.ts seam: a `Stub*` for dev,
 * a `Live*` (free OSM Nominatim), and a `resolve*()` gated on a `*_LIVE` flag. Unlike WhatsApp/Agora/LLM
 * this needs NO secret (Nominatim is keyless, like OSRM in maps.ts), so a missing flag falls back to the
 * stub rather than hard-erroring. Both methods DEGRADE on any failure (`[]` / `null`) so the pin-picker
 * can always fall back to a manual map pin.
 *
 * PDP (§4): the logger NEVER records the query string or coordinates — only the error name + the ref.
 */
const glog = logger('geocode');
const GEOCODE_TIMEOUT_MS = 5_000;

/** Kalimantan bounding box for Nominatim: westLon,northLat,eastLon,southLat (Kalimantan-only launch). */
const KALIMANTAN_VIEWBOX = '108.0,4.5,119.5,-4.5';

/**
 * Nominatim REQUIRES a descriptive User-Agent identifying the application — a browser fetch can't set
 * one (a reason geocoding moved server-side, D1). Override the contact at deploy via GEOCODE_USER_AGENT.
 */
const USER_AGENT = process.env.GEOCODE_USER_AGENT || `LintasFreight/1.0 (+${SITE_URL})`;

interface NominatimRow {
  lat: string;
  lon: string;
  name?: string;
  display_name?: string;
  error?: string;
}

/** Split a Nominatim name/display_name into a Google-style two-line {primary, secondary}. */
function splitName(name: string | undefined, displayName: string): { primary: string; secondary: string } {
  const parts = displayName.split(',').map((s) => s.trim()).filter(Boolean);
  const primary = (name && name.trim()) || parts[0] || displayName;
  const rest = parts.filter((p) => p !== primary);
  // Drop a trailing ", Indonesia" — it's the same for every Kalimantan result.
  if (rest.length && /indonesia/i.test(rest[rest.length - 1]!)) rest.pop();
  return { primary, secondary: rest.join(', ') };
}

/**
 * Dev stub (GEOCODE_LIVE unset): no network, deterministic. Search echoes the query as a single
 * Kalimantan-centroid result; reverse returns a neutral placeholder (no raw coordinates — B1) — so the
 * pin-picker UI is exercisable offline and tests are stable. Real geocoding needs GEOCODE_LIVE=true.
 */
class StubGeocode implements GeocodeVendor {
  async search(query: string, ref?: string): Promise<GeocodePlace[]> {
    recordCost({ vendor: 'geocode', op: 'search', costRupiah: 0, ref });
    const q = query.trim();
    if (q.length < 2) return [];
    return [{ lat: -1.0, lng: 116.9, primary: q, secondary: 'Contoh hasil — mode dev' }];
  }

  async reverse(lat: number, lng: number, ref?: string): Promise<GeocodePlace | null> {
    recordCost({ vendor: 'geocode', op: 'reverse', costRupiah: 0, ref });
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    return { lat, lng, primary: 'Lokasi pada peta', secondary: 'mode dev — alamat asli muncul saat live' };
  }
}

/**
 * OSM Nominatim (free, no API key — nominatim.openstreetmap.org). Suitable for the pilot; a keyed /
 * self-hosted provider (LocationIQ, Geoapify, Photon, self-host) drops in behind this same seam at
 * scale (D4). Every error (timeout, network, no result) returns `[]` / `null` so the UI degrades to a
 * manual pin. NOTE: the public server's 1-req/s policy + the cache/queue that respects it live in the
 * server actions (kirim/actions.ts), not here — this class is the raw provider call only.
 */
class LiveGeocode implements GeocodeVendor {
  async search(query: string, ref?: string): Promise<GeocodePlace[]> {
    const q = query.trim();
    if (q.length < 2) return [];
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), GEOCODE_TIMEOUT_MS);
    try {
      const url =
        `https://nominatim.openstreetmap.org/search` +
        `?q=${encodeURIComponent(q)}&format=jsonv2&limit=5&addressdetails=0` +
        `&countrycodes=id&viewbox=${KALIMANTAN_VIEWBOX}&bounded=1`;
      const res = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': USER_AGENT, 'Accept-Language': 'id' } });
      if (!res.ok) throw new Error(`nominatim_http_${res.status}`);
      const rows = (await res.json()) as NominatimRow[];
      recordCost({ vendor: 'geocode', op: 'search', costRupiah: 0, ref }); // Nominatim is free
      return rows
        .map((r) => {
          const { primary, secondary } = splitName(r.name, r.display_name ?? '');
          return { lat: parseFloat(r.lat), lng: parseFloat(r.lon), primary, secondary };
        })
        .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
    } catch (e) {
      glog.warn({ ref, err: e instanceof Error ? e.name : 'unknown' }, 'geocode search failed — empty result');
      return [];
    } finally {
      clearTimeout(timer);
    }
  }

  async reverse(lat: number, lng: number, ref?: string): Promise<GeocodePlace | null> {
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), GEOCODE_TIMEOUT_MS);
    try {
      const url =
        `https://nominatim.openstreetmap.org/reverse` +
        `?lat=${lat}&lon=${lng}&format=jsonv2&addressdetails=0&zoom=18`;
      const res = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': USER_AGENT, 'Accept-Language': 'id' } });
      if (!res.ok) throw new Error(`nominatim_http_${res.status}`);
      const r = (await res.json()) as NominatimRow;
      if (r.error || !r.display_name) throw new Error('nominatim_no_address');
      recordCost({ vendor: 'geocode', op: 'reverse', costRupiah: 0, ref });
      const { primary, secondary } = splitName(r.name, r.display_name);
      return { lat, lng, primary, secondary };
    } catch (e) {
      glog.warn({ ref, err: e instanceof Error ? e.name : 'unknown' }, 'geocode reverse failed — null');
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
}

/**
 * Pick the geocoder. Stub by default (dev/test — no network). When GEOCODE_LIVE=true the live provider
 * is OSM Nominatim (free, no key — so no hard-error-on-missing-cred guard, unlike LLM/WhatsApp/Agora).
 * Exported so the flag contract is unit-tested.
 */
export function resolveGeocode(): GeocodeVendor {
  return process.env.GEOCODE_LIVE === 'true' ? new LiveGeocode() : new StubGeocode();
}

export const geocode: GeocodeVendor = resolveGeocode();
