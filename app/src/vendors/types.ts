/**
 * Vendor wrapper interfaces. Every external service sits behind one of these so
 * it can be swapped / failed over, and so per-shipment cost is metered
 * (DATA-MODEL §4). M0 ships stub implementations only — no real API calls.
 */
import type { CargoMode } from '@lintas/types';

export interface LatLng {
  lat: number;
  lng: number;
}

export interface RouteResult {
  distanceKm: number;
  durationHours: number;
  provider: string;
}

export interface GpsPing {
  shipmentId: string;
  lat: number | null; // null in a dead zone
  lng: number | null;
  recordedAt: string;
}

export interface ChargeInput {
  orderId: string;
  amountRupiah: bigint;
  method: 'payment_intent' | 'checkout';
  customerPhone?: string;
}

export interface ChargeResult {
  provider: string;
  chargeRef: string;
  paymentRef?: string;
  status: 'pending';
}

export interface DisburseInput {
  payoutId: string;
  amountRupiah: bigint;
  bank: string;
  acctNo: string;
  acctName: string;
}

export interface DisburseResult {
  provider: string;
  disbursementRef: string;
  status: 'queued';
}

export interface StripePaymentWebhook {
  rawBody: string;
  signature: string;
}

export interface StripePaymentEvent {
  orderId: string;
  amountRupiah: bigint;
  paid: boolean;
  providerRef: string;
  eventType: string;
}

export interface WhatsAppVendor {
  sendOtp(toPhone: string, code: string, ref?: string): Promise<{ messageId: string }>;
  sendText(toPhone: string, body: string, ref?: string): Promise<{ messageId: string }>;
}

export interface MapsVendor {
  route(origin: LatLng, dest: LatLng, ref?: string): Promise<RouteResult>;
}

/** A geocoded place, shaped as a Google-style two-line result. */
export interface GeocodePlace {
  lat: number;
  lng: number;
  /** Primary line — the place / road name. */
  primary: string;
  /** Secondary line — the rest of the address (kelurahan, kota, provinsi); may be ''. */
  secondary: string;
}

/**
 * Geocoding wrapper for the /kirim pin-picker (BUILD-PLAN-MAP-PICKER.md). Like every vendor it ships
 * STUBBED: with `GEOCODE_LIVE` off the stub returns deterministic dev placeholders (no network), so dev
 * /test make no external calls. The real provider (free OSM Nominatim by default; a keyed/self-hosted
 * provider drops in behind this seam later) is selected by `resolveGeocode()`. Both methods DEGRADE on
 * any failure — `search` to `[]`, `reverse` to `null` — so the UI can always fall back to a manual map pin.
 */
export interface GeocodeVendor {
  /** Forward-geocode free text → ranked places. `[]` on any failure. */
  search(query: string, ref?: string): Promise<GeocodePlace[]>;
  /** Reverse-geocode a coordinate → the nearest address, or `null` on any failure. */
  reverse(lat: number, lng: number, ref?: string): Promise<GeocodePlace | null>;
}

export interface GpsVendor {
  ingestPing(ping: GpsPing): Promise<void>;
}

export interface StripeVendor {
  createCharge(input: ChargeInput, ref?: string): Promise<ChargeResult>;
  disburse(input: DisburseInput, ref?: string): Promise<DisburseResult>;
  /** Signature-verify an incoming Stripe webhook (invariant #3 seam). */
  verifyWebhookSignature(hook: StripePaymentWebhook): boolean;
  parsePaymentEvent(hook: StripePaymentWebhook): StripePaymentEvent | null;
}

export interface PutPhotoInput {
  /** what the photo is, for the object key prefix, e.g. 'weighbridge' | 'pod'. */
  kind: string;
  /** shipment/order id for attribution + a stable key prefix. */
  ref?: string;
  /** MIME type for the presigned PUT Content-Type header. */
  contentType?: string;
}

/**
 * Object storage for KTP/NPWP/STNK/photos (S3-compatible, Indonesia region per the
 * PDP law — a deploy-time concern). The app only ever stores the returned
 * `file_ref` (DATA-MODEL §0), never the bytes. With STORAGE_LIVE=true a presigned
 * PUT URL is returned so the client can upload bytes directly to R2 (private bucket,
 * no bytes through the app server). Viewing a stored photo requires a presigned GET.
 */
export interface StorageVendor {
  putPhoto(input: PutPhotoInput): Promise<{ fileRef: string; presignedPutUrl?: string }>;
  /** Generate a short-lived presigned GET URL for a stored object. Returns null for
   *  stub:// refs or when the object key is unknown. */
  getPhotoUrl(fileRef: string, ttlSec?: number): Promise<string | null>;
}

/** An LLM's cargo reading: the measurement mode + a suggested truck-class key. */
export interface CargoSuggestion {
  mode: CargoMode;
  /** A TruckClassKey string; the caller validates it against the known set. */
  suggestedClass: string;
}

/**
 * LLM wrapper (M8) — the classifier→LLM seam (DECISIONS 2.9). Like every vendor it
 * ships STUBBED: no model is wired in dev (no API key), so `suggestCargo` returns
 * `null` and callers FALL BACK to the deterministic keyword classifier — never a
 * faked AI answer. The real model (provider/model/prompt) is a deploy decision and
 * is recorded as deferred, exactly like real S3 / Stripe / WhatsApp.
 */
export interface LlmVendor {
  /** Suggest cargo mode + truck class from free text; `null` when unavailable. */
  suggestCargo(desc: string, ref?: string): Promise<CargoSuggestion | null>;
}

export interface NvidiaCarrierOption {
  carrierId: string;
  name: string;
  reliability: number | null;
  availableTrucks: number;
  priceLabel: string;
}

export interface NvidiaReasonInput {
  orderId: string;
  routeLabel: string;
  carriers: NvidiaCarrierOption[];
}

export interface NvidiaReasonResult {
  provider: 'stub' | 'nvidia';
  model: string;
  summary: string;
  recommendation: string;
  risk: 'low' | 'medium' | 'high';
  providerRef?: string;
}

export interface NvidiaVendor {
  reason(input: NvidiaReasonInput): Promise<NvidiaReasonResult>;
}

export interface StripeProcurementInput {
  provider: string;
  purpose: string;
  amountRupiah: number;
  budgetLimitRupiah: number;
  ref?: string;
}

export interface StripeProcurementResult {
  provider: 'stub' | 'stripe';
  status: 'approved';
  providerRef: string;
}

export interface StripeProjectsVendor {
  requestProcurement(input: StripeProcurementInput): Promise<StripeProcurementResult>;
}

/**
 * Voice-calling wrapper (in-app calls, DECISIONS D5 amended — voice yes, video no).
 * Media rides Agora Voice (token-scoped RTC channels; the channel = the M10 thread id).
 * Like every vendor it ships STUBBED: with `AGORA_LIVE` off the stub mints a deterministic
 * fake token (no real connection), so the call flow + history are testable in dev without
 * an Agora account. The real RTC token is minted SERVER-side from the App ID + App
 * Certificate (a SECRET) — the certificate NEVER reaches the client; the client gets only
 * `{ appId, channel, token, uid }`. NO recording API is wired anywhere (D5/PDP: never store audio).
 */
export interface VoiceVendor {
  /** The Agora App ID the client SDK initializes with (PUBLIC — never the certificate). */
  readonly appId: string;
  /**
   * Mint a channel-scoped RTC token for one participant `uid`. Server-only (uses the App
   * Certificate). Scoping to `channel` is what stops a token joining another conversation.
   */
  mintToken(channel: string, uid: number, ttlSec?: number): { token: string };
}
