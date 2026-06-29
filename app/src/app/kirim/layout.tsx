import type { ReactNode } from 'react';
// Leaflet base CSS, scoped to the /kirim segment — the only routes that render a map
// (MapPinPicker in /kirim, TrackMap in /kirim/[orderId]). Importing it in this server layout puts
// the tile-positioning rules in the route's initial document CSS, so they're present before the
// dynamic(ssr:false) map mounts (a per-component import becomes an async chunk in `next dev` that
// can land after the map paints → scrambled tiles). Keeps the CSS off every non-map page.
import 'leaflet/dist/leaflet.css';

export default function KirimLayout({ children }: { children: ReactNode }) {
  return children;
}
