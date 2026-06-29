/**
 * Reference locations for the route picker.
 *
 * Kalimantan-focused, per the DECIDED region bias ("Kalimantan first",
 * DECISIONS §0). This is a multi-choice reference list, NOT a configured pilot
 * lane — the first lane (DECISIONS 1.2) and launch scope (1.4) remain OPEN, so
 * nothing here gates or seeds a specific origin→destination.
 *
 * Coordinates are approximate, for distance estimation via the Maps vendor wrapper.
 */
export interface LocationRef {
  id: string;
  name: string;
  prov: string;
  kota: string;
  lat: number;
  lng: number;
}

export const LOCATIONS: LocationRef[] = [
  // Kalimantan Timur
  { id: 'bpn-port', name: 'Pelabuhan Semayang (Balikpapan)', prov: 'Kalimantan Timur', kota: 'Balikpapan', lat: -1.27, lng: 116.80 },
  { id: 'bpn-kik', name: 'Kawasan Industri Kariangau', prov: 'Kalimantan Timur', kota: 'Balikpapan', lat: -1.18, lng: 116.79 },
  { id: 'smd', name: 'Samarinda Kota', prov: 'Kalimantan Timur', kota: 'Samarinda', lat: -0.50, lng: 117.15 },
  { id: 'bontang', name: 'Bontang (kawasan industri)', prov: 'Kalimantan Timur', kota: 'Bontang', lat: 0.13, lng: 117.49 },
  { id: 'tenggarong', name: 'Tenggarong', prov: 'Kalimantan Timur', kota: 'Kutai Kartanegara', lat: -0.40, lng: 116.99 },
  { id: 'sangatta', name: 'Sangatta (tambang)', prov: 'Kalimantan Timur', kota: 'Kutai Timur', lat: 0.52, lng: 117.54 },
  // Kalimantan Selatan
  { id: 'bjm-port', name: 'Pelabuhan Trisakti (Banjarmasin)', prov: 'Kalimantan Selatan', kota: 'Banjarmasin', lat: -3.32, lng: 114.57 },
  { id: 'banjarbaru', name: 'Banjarbaru', prov: 'Kalimantan Selatan', kota: 'Banjarbaru', lat: -3.44, lng: 114.83 },
  { id: 'batulicin', name: 'Batulicin (tambang)', prov: 'Kalimantan Selatan', kota: 'Tanah Bumbu', lat: -3.44, lng: 115.97 },
  // Kalimantan Tengah
  { id: 'palangkaraya', name: 'Palangka Raya', prov: 'Kalimantan Tengah', kota: 'Palangka Raya', lat: -2.21, lng: 113.92 },
  { id: 'sampit', name: 'Sampit (pelabuhan)', prov: 'Kalimantan Tengah', kota: 'Kotawaringin Timur', lat: -2.53, lng: 112.95 },
  { id: 'pangkalanbun', name: 'Pangkalan Bun', prov: 'Kalimantan Tengah', kota: 'Kotawaringin Barat', lat: -2.68, lng: 111.62 },
  // Kalimantan Barat
  { id: 'pontianak', name: 'Pelabuhan Dwikora (Pontianak)', prov: 'Kalimantan Barat', kota: 'Pontianak', lat: -0.02, lng: 109.34 },
  { id: 'ketapang', name: 'Ketapang', prov: 'Kalimantan Barat', kota: 'Ketapang', lat: -1.85, lng: 109.98 },
  // Kalimantan Utara
  { id: 'tarakan', name: 'Tarakan', prov: 'Kalimantan Utara', kota: 'Tarakan', lat: 3.31, lng: 117.59 },
  { id: 'tanjungselor', name: 'Tanjung Selor', prov: 'Kalimantan Utara', kota: 'Bulungan', lat: 2.84, lng: 117.36 },
];

export function locationById(id: string): LocationRef | undefined {
  return LOCATIONS.find((l) => l.id === id);
}

/** Provinces in stable display order (insertion order of LOCATIONS). */
export function provinces(): string[] {
  return [...new Set(LOCATIONS.map((l) => l.prov))];
}

export function locationsInProvince(prov: string): LocationRef[] {
  return LOCATIONS.filter((l) => l.prov === prov);
}
