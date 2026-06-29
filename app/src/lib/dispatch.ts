/**
 * Dispatch + driver (M4) — pure domain helpers (DB-free, unit-tested).
 *
 * The no-login driver job view is reached by a per-driver join code (DATA-MODEL:
 * `Driver.join_code` — "no-login driver view; scoped, revocable"). On acceptance
 * the platform relays the job to the driver over WhatsApp with a link to that view
 * (strategy.md: "DRIVER: normal WhatsApp + no-login join-code job view").
 *
 * M4 is READ-ONLY for the driver: it shows job details + a way to reach the
 * dispatcher. Execution (loading/in_transit/POD/weighbridge/pings) is M5 (2.6) and
 * is deliberately NOT here. The customer's PIC phone is never surfaced to the
 * driver (disintermediation, DECISIONS 1.7) — coordination routes via the dispatcher.
 */
import { normalizePhone } from '@/lib/phone';
import type { ShipmentState } from '@lintas/types';

/** Shipment states that count as an "active job" the driver/dispatcher acts on
 *  (everything before `delivered`). The driver soft-lock uses the same set. */
export const ACTIVE_SHIPMENT_STATES: readonly ShipmentState[] = ['assigned', 'loading', 'in_transit'] as const;

/** Path to a driver's no-login job view for a join code. */
export function driverJoinPath(joinCode: string): string {
  return `/supir/${encodeURIComponent(joinCode)}`;
}

/**
 * Absolute URL to the driver view given an app base URL. Falls back to the
 * relative path when no base is configured (still useful in dev logs / when the
 * link is opened on the same origin).
 */
export function driverJoinUrl(joinCode: string, baseUrl?: string | null): string {
  const path = driverJoinPath(joinCode);
  const base = (baseUrl ?? '').replace(/\/+$/, '');
  return base ? `${base}${path}` : path;
}

/**
 * wa.me deep link to chat a phone number (digits only, no leading +), with an
 * optional prefilled message. Returns null if the phone is missing/implausible so
 * the UI can hide the button rather than render a broken link.
 */
export function waMeLink(phone: string | null | undefined, text?: string): string | null {
  if (!phone) return null;
  const norm = normalizePhone(phone);
  if (!norm) return null;
  const digits = norm.replace(/^\+/, '');
  return `https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
}

export interface DriverJobSummary {
  originKota: string | null;
  destKota: string | null;
  cargoDesc: string | null;
  weightTon: number | null;
  truckType: string | null;
  truckPlate: string | null;
}

/**
 * The WhatsApp message a driver receives when assigned a job (the relay).
 * Short, plain, link-led — the driver opens the link to see full details with no
 * login. No price or customer contact (that's the dispatcher's, not the driver's).
 */
export function buildDriverJobMessage(args: {
  driverName: string | null;
  carrierName: string;
  job: DriverJobSummary;
  joinUrl: string;
}): string {
  const { driverName, carrierName, job, joinUrl } = args;
  const route = `${job.originKota ?? '—'} → ${job.destKota ?? '—'}`;
  const cargo = [job.cargoDesc || 'Cargo', job.weightTon != null ? `${job.weightTon} ton` : null].filter(Boolean).join(' · ');
  const unit = [job.truckType, job.truckPlate].filter(Boolean).join(' ');
  const hello = driverName ? `Hi ${driverName}, ` : 'Hi, ';
  return [
    `${hello}you have a new task from ${carrierName} (via Lintas):`,
    `Route: ${route}`,
    `Cargo: ${cargo}`,
    unit ? `Unit: ${unit}` : null,
    '',
    `Task details (no login): ${joinUrl}`,
  ]
    .filter((l): l is string => l !== null)
    .join('\n');
}
