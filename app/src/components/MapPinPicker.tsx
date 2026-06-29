'use client';

import { useEffect, useRef, useState } from 'react';
import type * as LeafletNS from 'leaflet';
import { geocodeSearch, geocodeReverse } from '@/app/kirim/actions';
import type { GeocodePlace } from '@/vendors/types';
import { haversineKm } from '@/lib/geo';

/**
 * Map pin-picker (Leaflet + OpenStreetMap, D6). Google-Maps-style flow (BUILD-PLAN-MAP-PICKER.md):
 * - Type a name → results show (forward-geocode via the SERVER geocode seam — cached + rate-limited,
 *   so the public Nominatim 1-req/s policy is respected and a keyed/self-hosted provider can drop in
 *   later without touching this component).
 * - No result (or a transient hiccup) → a signposted "geser peta untuk taruh pin" fallback; the user
 *   drags the MAP under the fixed centre crosshair, and `onChange` fires on every `moveend`.
 * - Drop a pin → the address of that point is shown back (reverse-geocode, debounced + only when the
 *   centre moved a meaningful distance) and can be copied into the landmark note via `onUseAddress`.
 * - External `value` updates (e.g. "Gunakan lokasi saya" GPS shortcut) pan the map without re-emitting.
 * - Leaflet touches `window`, so the parent must load this with `dynamic(..., { ssr: false })`.
 *
 * PDP note (§4): address search + the reverse-lookup of the chosen pin go server-side to the geocoder;
 * the query + coordinates are never logged.
 */
export interface LatLng { lat: number; lng: number }

interface Props {
  value: LatLng | null;
  onChange: (p: LatLng) => void;
  center: LatLng;
  /** Optional — receives a human address ("Jl. …, Kota") the user chose to reuse as the landmark note. */
  onUseAddress?: (text: string) => void;
  /** When true (B1), the search box is hidden behind a small "Cari nama tempat" toggle — the map drag
   *  is the primary primitive; search is revealed on demand. Default false = search shown inline. */
  searchCollapsed?: boolean;
}

const SEARCH_DEBOUNCE_MS = 1000;
const REVERSE_DEBOUNCE_MS = 700;
const REVERSE_MIN_MOVE_M = 25; // skip reverse-geocoding for a sub-25 m nudge (same address)

type SearchState = 'idle' | 'searching' | 'results' | 'empty';
type AddressState = 'idle' | 'searching' | 'found' | 'none';

function addressLabel(p: GeocodePlace): string {
  return p.secondary ? `${p.primary}, ${p.secondary}` : p.primary;
}

export default function MapPinPicker({ value, onChange, center, onUseAddress, searchCollapsed = false }: Props) {
  const [showSearch, setShowSearch] = useState(!searchCollapsed);
  const mapElRef  = useRef<HTMLDivElement>(null);
  const mapRef    = useRef<LeafletNS.Map | null>(null);
  const isProg    = useRef(false); // true during programmatic pan → skip onChange in moveend
  const onChgRef  = useRef(onChange);
  onChgRef.current = onChange;

  // Address-search state
  const [query, setQuery]             = useState('');
  const [suggestions, setSuggestions] = useState<GeocodePlace[]>([]);
  const [searchState, setSearchState] = useState<SearchState>('idle');

  // Reverse-geocode read-back state
  const [address, setAddress]           = useState<GeocodePlace | null>(null);
  const [addressState, setAddressState] = useState<AddressState>('idle');
  const reverseTimer       = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastReverseLL      = useRef<LatLng | null>(null);
  const scheduleReverseRef = useRef<(lat: number, lng: number) => void>(() => {});

  // Debounced reverse-geocode of the crosshair point; skipped for a negligible move. Reassigned each
  // render (like onChgRef) so the once-registered moveend handler always calls the latest closure.
  scheduleReverseRef.current = (lat: number, lng: number) => {
    if (reverseTimer.current) clearTimeout(reverseTimer.current);
    reverseTimer.current = setTimeout(async () => {
      const last = lastReverseLL.current;
      if (last && haversineKm(last, { lat, lng }) * 1000 < REVERSE_MIN_MOVE_M) return; // same spot → keep address
      lastReverseLL.current = { lat, lng };
      setAddressState('searching');
      const r = await geocodeReverse(lat, lng);
      const cur = lastReverseLL.current; // ignore a stale response if the crosshair has moved on
      if (!cur || cur.lat !== lat || cur.lng !== lng) return;
      const place = r.ok ? r.data : null;
      setAddress(place);
      setAddressState(place ? 'found' : 'none');
    }, REVERSE_DEBOUNCE_MS);
  };

  // ── Map init (once) ──────────────────────────────────────────────────────
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const L = await import('leaflet');
      if (cancelled || !mapElRef.current || mapRef.current) return;
      const start = value ?? center;
      const map = L.map(mapElRef.current, { zoomControl: true }).setView([start.lat, start.lng], 13);
      mapRef.current = map;
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        maxZoom: 19,
      }).addTo(map);
      // Emit the map centre on user drag/zoom — but not on programmatic pans — and reverse-geocode it.
      map.on('moveend', () => {
        if (isProg.current) { isProg.current = false; return; }
        const c = map.getCenter();
        onChgRef.current({ lat: c.lat, lng: c.lng });
        scheduleReverseRef.current(c.lat, c.lng);
      });
      // Leaflet may measure the container at 0 px if it mounts inside a just-revealed step; the
      // re-measure can fire a synthetic moveend — flag it programmatic so the mount doesn't emit a pin
      // (onChange) or reverse-geocode the centroid the user never picked. invalidateSize() fires that
      // moveend synchronously (animate:false), so the trailing reset clears the flag if no move occurred.
      setTimeout(() => {
        isProg.current = true;
        map.invalidateSize();
        isProg.current = false;
      }, 0);
    })();
    return () => {
      cancelled = true;
      if (reverseTimer.current) clearTimeout(reverseTimer.current);
      mapRef.current?.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── External value updates (GPS shortcut, search result via parent) ──────
  useEffect(() => {
    if (!mapRef.current || !value) return;
    mapRef.current.stop(); // end any in-flight animation before marking programmatic
    isProg.current = true;
    mapRef.current.panTo([value.lat, value.lng]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value?.lat, value?.lng]);

  // ── Pan to new kabupaten centroid when dropdown changes (no pin yet) ─────
  useEffect(() => {
    if (!mapRef.current || value) return;
    mapRef.current.stop(); // end any in-flight animation before marking programmatic
    isProg.current = true;
    mapRef.current.setView([center.lat, center.lng]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [center.lat, center.lng]);

  // ── Address search via the server geocode seam (debounced) ───────────────
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) { setSuggestions([]); setSearchState('idle'); return; }
    let cancelled = false;
    const id = setTimeout(async () => {
      setSearchState('searching');
      // The seam returns [] on no-result OR any transient failure (graceful degrade), which all map
      // to the same "geser peta" fallback — clearer for a low-literacy user than a scary error.
      const r = await geocodeSearch(q);
      if (cancelled) return;
      const places = r.ok ? r.data : [];
      setSuggestions(places);
      setSearchState(places.length > 0 ? 'results' : 'empty');
    }, SEARCH_DEBOUNCE_MS);
    return () => { cancelled = true; clearTimeout(id); };
  }, [query]);

  function selectSuggestion(p: GeocodePlace) {
    setSuggestions([]);
    setSearchState('idle');
    setQuery(p.primary);
    // The search result already carries an address — show it + seed the reverse guard so the moveend
    // it triggers doesn't re-reverse-geocode the same point.
    setAddress(p);
    setAddressState('found');
    lastReverseLL.current = { lat: p.lat, lng: p.lng };
    const map = mapRef.current;
    if (!map) return;
    // User-initiated selection — isProg stays false so moveend emits the new pin.
    map.setView([p.lat, p.lng], 15);
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {/* Address search — collapsed by default (B1) so map-drag is the primary primitive; a small
          toggle reveals it on demand. */}
      {!showSearch && (
        <button type="button" onClick={() => setShowSearch(true)}
          style={{ alignSelf: 'flex-start', background: 'none', border: 'none', color: 'var(--amber)', cursor: 'pointer', padding: '2px 0', fontSize: 13 }}>
          🔍 Search place name
        </button>
      )}
      {showSearch && (
      <div style={{ position: 'relative' }}>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onBlur={() => setTimeout(() => setSuggestions([]), 200)}
          placeholder="Search place name or address..."
          aria-label="Search location"
          style={{
            width: '100%', padding: '8px 12px', borderRadius: 8,
            border: '1px solid var(--line)', fontSize: 14,
            background: 'var(--surface)', boxSizing: 'border-box',
          }}
        />
        {searchState === 'searching' && (
          <span style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', fontSize: 12, color: 'var(--ink-2)' }}>
            …
          </span>
        )}
        {searchState === 'results' && suggestions.length > 0 && (
          <ul
            role="listbox"
            aria-label="Search results"
            style={{
              position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 2000,
              background: 'var(--surface)', border: '1px solid var(--line)',
              borderRadius: 8, margin: 0, padding: 0, listStyle: 'none',
              maxHeight: 220, overflowY: 'auto', boxShadow: '0 4px 12px rgba(0,0,0,.1)',
            }}
          >
            {suggestions.map((s, i) => (
              <li
                key={i}
                role="option"
                aria-selected={false}
                onPointerDown={() => selectSuggestion(s)}
                style={{
                  padding: '8px 12px', cursor: 'pointer',
                  borderBottom: i < suggestions.length - 1 ? '1px solid var(--line)' : 'none',
                  lineHeight: 1.35,
                }}
              >
                <div style={{ fontWeight: 600, fontSize: 13 }}>{s.primary}</div>
                {s.secondary && (
                  <div style={{ fontSize: 11.5, color: 'var(--ink-2)', marginTop: 1 }}>{s.secondary}</div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
      )}

      {/* No-results → drop a pin instead (the signposted fallback) */}
      {searchState === 'empty' && (
        <p role="status" style={{ margin: '0 2px', fontSize: 12.5, color: 'var(--ink-2)', lineHeight: 1.4 }}>
          No results. Move the map below to place the pin at the right location.
        </p>
      )}

      {/* Map with fixed crosshair */}
      <div style={{ position: 'relative', borderRadius: 11, border: '1px solid var(--line)', overflow: 'hidden', height: 220 }}>
        <div
          ref={mapElRef}
          role="application"
          aria-label="Map. Drag the map to position the marker in the center, or use the search box above."
          style={{ height: '100%' }}
        />
        {/* Fixed amber crosshair at map centre — always shows where the pin will land */}
        <div
          aria-hidden="true"
          style={{
            position: 'absolute', top: '50%', left: '50%',
            transform: 'translate(-50%, -50%)',
            pointerEvents: 'none', zIndex: 1000,
          }}
        >
          <svg width={28} height={28} viewBox="0 0 28 28" fill="none" xmlns="http://www.w3.org/2000/svg">
            <circle cx="14" cy="14" r="4" fill="#F96E43" stroke="#fff" strokeWidth="2" />
            <line x1="14" y1="1"  x2="14" y2="9"  stroke="#F96E43" strokeWidth="2" strokeLinecap="round" />
            <line x1="14" y1="19" x2="14" y2="27" stroke="#F96E43" strokeWidth="2" strokeLinecap="round" />
            <line x1="1"  y1="14" x2="9"  y2="14" stroke="#F96E43" strokeWidth="2" strokeLinecap="round" />
            <line x1="19" y1="14" x2="27" y2="14" stroke="#F96E43" strokeWidth="2" strokeLinecap="round" />
          </svg>
        </div>
      </div>

      {/* Reverse-geocode read-back of the crosshair point */}
      {addressState === 'searching' && (
        <p style={{ margin: '0 2px', fontSize: 12.5, color: 'var(--ink-2)', lineHeight: 1.4 }}>Mencari alamat titik ini…</p>
      )}
      {addressState === 'found' && address && (
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, margin: '0 2px', fontSize: 12.5 }}>
          <span style={{ flex: 1, color: 'var(--ink-2)', lineHeight: 1.4 }}>📍 {addressLabel(address)}</span>
          {onUseAddress && (
            <button
              type="button"
              className="btn ghost"
              onClick={() => onUseAddress(addressLabel(address))}
              style={{ flexShrink: 0, padding: '4px 10px', fontSize: 11.5, whiteSpace: 'nowrap' }}
            >
              Pakai jadi patokan
            </button>
          )}
        </div>
      )}
      {addressState === 'none' && (
        <p style={{ margin: '0 2px', fontSize: 12.5, color: 'var(--ink-2)', lineHeight: 1.4 }}>
          Alamat titik tidak ditemukan — isi patokan manual di bawah saja.
        </p>
      )}
    </div>
  );
}
