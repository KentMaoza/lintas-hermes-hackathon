'use client';

import { useEffect, useRef } from 'react';
import type * as LeafletNS from 'leaflet';

/**
 * Live shipment-tracking map (Leaflet + OpenStreetMap — free, no API key; reuses the Wave C
 * pin-picker stack). Shows the origin → destination endpoints, the breadcrumb of GPS milestone
 * pings, and the truck's last-known position as a moving marker. Read-only (no interaction). The
 * route line is a straight indicative segment (real road geometry needs the Maps vendor, still
 * stubbed) — same indicative intent as the design's tracking view. Load with `dynamic(..., ssr:false)`.
 */
export interface LatLng { lat: number; lng: number }
interface Props {
  origin: LatLng | null;
  dest: LatLng | null;
  lastKnown: LatLng | null; // the truck's most recent located ping
  trail: LatLng[]; // older located milestone pings (breadcrumb)
}

const dot = (color: string, size = 12) =>
  `<div style="width:${size}px;height:${size}px;border-radius:50%;background:${color};border:2px solid #fff;box-shadow:0 1px 3px rgba(0,0,0,.4)"></div>`;
const TRUCK_HTML =
  '<div style="font-size:22px;line-height:22px;filter:drop-shadow(0 1px 2px rgba(0,0,0,.4))">🚚</div>';

export default function TrackMap({ origin, dest, lastKnown, trail }: Props) {
  const elRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletNS.Map | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const L = await import('leaflet');
      if (cancelled || !elRef.current || mapRef.current) return;
      const pts: LatLng[] = [origin, dest, lastKnown, ...trail].filter((p): p is LatLng => p != null);
      const center = pts[0] ?? { lat: -1.0, lng: 116.9 }; // Kalimantan-ish fallback
      const map = L.map(elRef.current, { zoomControl: false, attributionControl: false, dragging: true, scrollWheelZoom: false }).setView([center.lat, center.lng], 9);
      mapRef.current = map;
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '&copy; OpenStreetMap', maxZoom: 19 }).addTo(map);

      const icon = (html: string, size: number) => L.divIcon({ className: '', html, iconSize: [size, size], iconAnchor: [size / 2, size / 2] });
      if (origin) L.marker([origin.lat, origin.lng], { icon: icon(dot('#1E6E55', 14), 14) }).addTo(map).bindTooltip('Origin');
      if (dest) L.marker([dest.lat, dest.lng], { icon: icon(dot('#F96E43', 14), 14) }).addTo(map).bindTooltip('Destination');
      // indicative route line origin → dest
      if (origin && dest) L.polyline([[origin.lat, origin.lng], [dest.lat, dest.lng]], { color: '#2C5566', weight: 2, opacity: 0.5, dashArray: '6 6' }).addTo(map);
      // breadcrumb of older pings
      for (const p of trail) L.marker([p.lat, p.lng], { icon: icon(dot('#A8331F', 8), 8) }).addTo(map);
      // the truck's last-known position
      if (lastKnown) L.marker([lastKnown.lat, lastKnown.lng], { icon: icon(TRUCK_HTML, 24), zIndexOffset: 1000 }).addTo(map).bindTooltip('Last known position', { permanent: false });

      if (pts.length > 1) {
        const b = L.latLngBounds(pts.map((p) => [p.lat, p.lng] as [number, number]));
        map.fitBounds(b, { padding: [28, 28], maxZoom: 12 });
      }
      setTimeout(() => map.invalidateSize(), 0);
    })();
    return () => { cancelled = true; mapRef.current?.remove(); mapRef.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [origin?.lat, origin?.lng, dest?.lat, dest?.lng, lastKnown?.lat, lastKnown?.lng, trail.length]);

  return (
    <div
      ref={elRef}
      role="img"
      aria-label="Fleet position map"
      style={{ height: 220, borderRadius: 11, border: '1px solid var(--line)', overflow: 'hidden', marginBottom: 12 }}
    />
  );
}
