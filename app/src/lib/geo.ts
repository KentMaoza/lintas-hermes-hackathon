/**
 * Shared geo math. One canonical great-circle distance used by both the maps
 * vendor (sourcing distance) and the tracking ETA, so the road-factor / distance
 * heuristic can't drift between two copies (review #9).
 */
const EARTH_R_KM = 6371;

export function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_R_KM * Math.asin(Math.sqrt(s));
}

/**
 * A maps deep link to a coordinate — the driver's "Buka di Maps" for a precise
 * pickup/drop-off pin. Returns null for a missing/invalid fix so callers render the
 * landmark note alone instead of a broken link. Universal `geo:`-style web URL that
 * opens Google Maps / the device's default maps app.
 */
export function mapsLink(lat: number | null | undefined, lng: number | null | undefined): string | null {
  if (lat == null || lng == null || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
}
