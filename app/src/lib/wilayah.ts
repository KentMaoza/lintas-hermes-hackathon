/**
 * Static Kalimantan wilayah reference (K3 — DECISIONS rev 36).
 *
 * 56 kabupaten/kota across all 5 Kalimantan provinces.
 * Centroids are approximate municipality/regency centroids — accurate enough for
 * haversine distance estimation; replace with OSM/OSRM in Wave 5 for road routing.
 *
 * Fields:
 *   id   — stable slug (never changes; safe to store in URLs/state)
 *   prov — province name (matches the 5 Kalimantan provinces)
 *   kab  — formal display name ("Kota Balikpapan" / regency name without "Kabupaten" prefix)
 *   kota — short name used for lane-history lane keys in Order.originKota/destKota;
 *           for municipalities this strips "Kota ", for regencies equals kab
 *   lat/lng — centroid (WGS-84 decimal degrees)
 */
export interface Kabupaten {
  id: string;
  prov: string;
  kab: string;
  kota: string;
  lat: number;
  lng: number;
}

export const WILAYAH: Kabupaten[] = [
  // ── Kalimantan Timur (10) ─────────────────────────────────────────────────
  { id: 'kaltim-balikpapan',     prov: 'Kalimantan Timur', kab: 'Kota Balikpapan',       kota: 'Balikpapan',          lat: -1.267,  lng: 116.829 },
  { id: 'kaltim-samarinda',      prov: 'Kalimantan Timur', kab: 'Kota Samarinda',         kota: 'Samarinda',           lat: -0.502,  lng: 117.154 },
  { id: 'kaltim-bontang',        prov: 'Kalimantan Timur', kab: 'Kota Bontang',           kota: 'Bontang',             lat:  0.134,  lng: 117.499 },
  { id: 'kaltim-kutai-kar',      prov: 'Kalimantan Timur', kab: 'Kutai Kartanegara',      kota: 'Kutai Kartanegara',   lat: -0.450,  lng: 117.025 },
  { id: 'kaltim-kutai-timur',    prov: 'Kalimantan Timur', kab: 'Kutai Timur',            kota: 'Kutai Timur',         lat:  1.200,  lng: 117.550 },
  { id: 'kaltim-kutai-barat',    prov: 'Kalimantan Timur', kab: 'Kutai Barat',            kota: 'Kutai Barat',         lat: -0.400,  lng: 115.500 },
  { id: 'kaltim-berau',          prov: 'Kalimantan Timur', kab: 'Berau',                  kota: 'Berau',               lat:  2.150,  lng: 117.500 },
  { id: 'kaltim-paser',          prov: 'Kalimantan Timur', kab: 'Paser',                  kota: 'Paser',               lat: -1.800,  lng: 116.150 },
  { id: 'kaltim-mahakam-ulu',    prov: 'Kalimantan Timur', kab: 'Mahakam Ulu',            kota: 'Mahakam Ulu',         lat: -0.100,  lng: 115.000 },
  { id: 'kaltim-ppu',            prov: 'Kalimantan Timur', kab: 'Penajam Paser Utara',    kota: 'Penajam Paser Utara', lat: -1.500,  lng: 116.550 },
  // ── Kalimantan Selatan (13) ───────────────────────────────────────────────
  { id: 'kalsel-banjarmasin',    prov: 'Kalimantan Selatan', kab: 'Kota Banjarmasin',     kota: 'Banjarmasin',         lat: -3.323,  lng: 114.591 },
  { id: 'kalsel-banjarbaru',     prov: 'Kalimantan Selatan', kab: 'Kota Banjarbaru',      kota: 'Banjarbaru',          lat: -3.442,  lng: 114.834 },
  { id: 'kalsel-banjar',         prov: 'Kalimantan Selatan', kab: 'Banjar',               kota: 'Banjar',              lat: -3.600,  lng: 115.000 },
  { id: 'kalsel-barito-kuala',   prov: 'Kalimantan Selatan', kab: 'Barito Kuala',         kota: 'Barito Kuala',        lat: -3.100,  lng: 114.300 },
  { id: 'kalsel-tapin',          prov: 'Kalimantan Selatan', kab: 'Tapin',                kota: 'Tapin',               lat: -3.000,  lng: 115.000 },
  { id: 'kalsel-hss',            prov: 'Kalimantan Selatan', kab: 'Hulu Sungai Selatan',  kota: 'Hulu Sungai Selatan', lat: -2.700,  lng: 115.650 },
  { id: 'kalsel-hst',            prov: 'Kalimantan Selatan', kab: 'Hulu Sungai Tengah',   kota: 'Hulu Sungai Tengah',  lat: -2.500,  lng: 115.500 },
  { id: 'kalsel-hsu',            prov: 'Kalimantan Selatan', kab: 'Hulu Sungai Utara',    kota: 'Hulu Sungai Utara',   lat: -2.100,  lng: 115.650 },
  { id: 'kalsel-tabalong',       prov: 'Kalimantan Selatan', kab: 'Tabalong',             kota: 'Tabalong',            lat: -2.250,  lng: 115.900 },
  { id: 'kalsel-balangan',       prov: 'Kalimantan Selatan', kab: 'Balangan',             kota: 'Balangan',            lat: -2.600,  lng: 115.850 },
  { id: 'kalsel-kotabaru',       prov: 'Kalimantan Selatan', kab: 'Kotabaru',             kota: 'Kotabaru',            lat: -2.750,  lng: 116.250 },
  { id: 'kalsel-tanah-laut',     prov: 'Kalimantan Selatan', kab: 'Tanah Laut',           kota: 'Tanah Laut',          lat: -3.900,  lng: 114.950 },
  { id: 'kalsel-tanah-bumbu',    prov: 'Kalimantan Selatan', kab: 'Tanah Bumbu',          kota: 'Tanah Bumbu',         lat: -3.550,  lng: 115.700 },
  // ── Kalimantan Tengah (14) ───────────────────────────────────────────────
  { id: 'kalteng-palangkaraya',  prov: 'Kalimantan Tengah', kab: 'Kota Palangka Raya',    kota: 'Palangka Raya',       lat: -2.207,  lng: 113.921 },
  { id: 'kalteng-kapuas',        prov: 'Kalimantan Tengah', kab: 'Kapuas',                kota: 'Kapuas',              lat: -2.800,  lng: 114.500 },
  { id: 'kalteng-barito-sel',    prov: 'Kalimantan Tengah', kab: 'Barito Selatan',        kota: 'Barito Selatan',      lat: -1.900,  lng: 114.050 },
  { id: 'kalteng-barito-utr',    prov: 'Kalimantan Tengah', kab: 'Barito Utara',          kota: 'Barito Utara',        lat: -0.850,  lng: 114.300 },
  { id: 'kalteng-barito-tim',    prov: 'Kalimantan Tengah', kab: 'Barito Timur',          kota: 'Barito Timur',        lat: -1.800,  lng: 115.200 },
  { id: 'kalteng-sukamara',      prov: 'Kalimantan Tengah', kab: 'Sukamara',              kota: 'Sukamara',            lat: -2.500,  lng: 111.350 },
  { id: 'kalteng-lamandau',      prov: 'Kalimantan Tengah', kab: 'Lamandau',              kota: 'Lamandau',            lat: -2.000,  lng: 111.850 },
  { id: 'kalteng-seruyan',       prov: 'Kalimantan Tengah', kab: 'Seruyan',               kota: 'Seruyan',             lat: -2.700,  lng: 112.300 },
  { id: 'kalteng-katingan',      prov: 'Kalimantan Tengah', kab: 'Katingan',              kota: 'Katingan',            lat: -1.700,  lng: 113.150 },
  { id: 'kalteng-pulang-pisau',  prov: 'Kalimantan Tengah', kab: 'Pulang Pisau',          kota: 'Pulang Pisau',        lat: -2.900,  lng: 114.050 },
  { id: 'kalteng-gunung-mas',    prov: 'Kalimantan Tengah', kab: 'Gunung Mas',            kota: 'Gunung Mas',          lat: -1.300,  lng: 113.600 },
  { id: 'kalteng-murung-raya',   prov: 'Kalimantan Tengah', kab: 'Murung Raya',           kota: 'Murung Raya',         lat: -0.500,  lng: 114.000 },
  { id: 'kalteng-kobar',         prov: 'Kalimantan Tengah', kab: 'Kotawaringin Barat',    kota: 'Kotawaringin Barat',  lat: -2.400,  lng: 111.500 },
  { id: 'kalteng-kotim',         prov: 'Kalimantan Tengah', kab: 'Kotawaringin Timur',    kota: 'Kotawaringin Timur',  lat: -2.100,  lng: 113.100 },
  // ── Kalimantan Barat (14) ────────────────────────────────────────────────
  { id: 'kalbar-pontianak',      prov: 'Kalimantan Barat', kab: 'Kota Pontianak',         kota: 'Pontianak',           lat: -0.022,  lng: 109.341 },
  { id: 'kalbar-singkawang',     prov: 'Kalimantan Barat', kab: 'Kota Singkawang',        kota: 'Singkawang',          lat:  0.888,  lng: 108.983 },
  { id: 'kalbar-mempawah',       prov: 'Kalimantan Barat', kab: 'Mempawah',               kota: 'Mempawah',            lat: -0.350,  lng: 109.100 },
  { id: 'kalbar-landak',         prov: 'Kalimantan Barat', kab: 'Landak',                 kota: 'Landak',              lat:  0.300,  lng: 109.700 },
  { id: 'kalbar-sanggau',        prov: 'Kalimantan Barat', kab: 'Sanggau',                kota: 'Sanggau',             lat:  0.120,  lng: 110.600 },
  { id: 'kalbar-sekadau',        prov: 'Kalimantan Barat', kab: 'Sekadau',                kota: 'Sekadau',             lat: -0.500,  lng: 110.650 },
  { id: 'kalbar-sintang',        prov: 'Kalimantan Barat', kab: 'Sintang',                kota: 'Sintang',             lat:  0.070,  lng: 111.500 },
  { id: 'kalbar-kapuas-hulu',    prov: 'Kalimantan Barat', kab: 'Kapuas Hulu',            kota: 'Kapuas Hulu',         lat:  1.000,  lng: 113.000 },
  { id: 'kalbar-melawi',         prov: 'Kalimantan Barat', kab: 'Melawi',                 kota: 'Melawi',              lat: -0.500,  lng: 111.900 },
  { id: 'kalbar-bengkayang',     prov: 'Kalimantan Barat', kab: 'Bengkayang',             kota: 'Bengkayang',          lat:  0.850,  lng: 109.500 },
  { id: 'kalbar-sambas',         prov: 'Kalimantan Barat', kab: 'Sambas',                 kota: 'Sambas',              lat:  1.350,  lng: 109.300 },
  { id: 'kalbar-kubu-raya',      prov: 'Kalimantan Barat', kab: 'Kubu Raya',              kota: 'Kubu Raya',           lat: -0.300,  lng: 109.400 },
  { id: 'kalbar-kayong-utara',   prov: 'Kalimantan Barat', kab: 'Kayong Utara',           kota: 'Kayong Utara',        lat: -1.200,  lng: 110.200 },
  { id: 'kalbar-ketapang',       prov: 'Kalimantan Barat', kab: 'Ketapang',               kota: 'Ketapang',            lat: -1.850,  lng: 110.000 },
  // ── Kalimantan Utara (5) ─────────────────────────────────────────────────
  { id: 'kalut-tarakan',         prov: 'Kalimantan Utara', kab: 'Kota Tarakan',           kota: 'Tarakan',             lat:  3.316,  lng: 117.632 },
  { id: 'kalut-bulungan',        prov: 'Kalimantan Utara', kab: 'Bulungan',               kota: 'Bulungan',            lat:  2.400,  lng: 117.200 },
  { id: 'kalut-malinau',         prov: 'Kalimantan Utara', kab: 'Malinau',                kota: 'Malinau',             lat:  2.500,  lng: 116.300 },
  { id: 'kalut-nunukan',         prov: 'Kalimantan Utara', kab: 'Nunukan',                kota: 'Nunukan',             lat:  4.150,  lng: 117.600 },
  { id: 'kalut-tana-tidung',     prov: 'Kalimantan Utara', kab: 'Tana Tidung',            kota: 'Tana Tidung',         lat:  3.500,  lng: 117.050 },
];

/** Distinct province names in the order they appear in WILAYAH. */
export const PROVINCES: string[] = Array.from(
  new Map(WILAYAH.map((k) => [k.prov, true])).keys(),
);

export function kabupatenByProv(prov: string): Kabupaten[] {
  return WILAYAH.filter((k) => k.prov === prov);
}

export function kabupatenById(id: string): Kabupaten | undefined {
  return WILAYAH.find((k) => k.id === id);
}

/** Best-effort reverse lookup by the persisted kab/kota name (rebook prefill, D3). */
export function kabupatenByName(name: string | null | undefined): Kabupaten | undefined {
  if (!name) return undefined;
  const n = name.trim().toLowerCase();
  return WILAYAH.find((k) => k.kab.toLowerCase() === n) ?? WILAYAH.find((k) => k.kota.toLowerCase() === n);
}

/**
 * Canonical, directional route token for flat per-lane pricing (WS2 / P-1). Built from the two
 * kabupaten/kota ids so carrier authoring (Harga editor dropdowns) and order resolution
 * (kirim/actions) agree on the same key. Lives here (pure, client-safe) so both the client editor
 * and the server quote path share it without pulling quote.ts into the client bundle.
 */
export function laneKey(originKabId: string, destKabId: string): string {
  return `${originKabId.trim().toLowerCase()}__${destKabId.trim().toLowerCase()}`;
}

/** Inverse of `laneKey` — recover the two kab ids from a stored routeKey (null if malformed). */
export function splitLaneKey(routeKey: string | null | undefined): { originKabId: string; destKabId: string } | null {
  if (!routeKey) return null;
  const parts = routeKey.split('__');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  return { originKabId: parts[0], destKabId: parts[1] };
}
