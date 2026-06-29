/**
 * Pure English copy + dedup keys for the "Lintas" system/notification channel
 * (BUILD-PLAN-CHAT-WHATSAPP.md, Slice 2). DB-free + vendor-free → unit-tested in isolation.
 *
 * 1.7 / PDP: every template is NAME/ids-only — NEVER a counterparty phone, and NEVER the
 * commission/gross split (the carrier sees ONLY its own payout figure). The dedupKey is an event
 * ref ("offer:ord_…", "paid:ord_…"), not PII.
 *
 * dedupKey is OMITTED for state-machine-guarded once-only events (admin verification) so a genuine
 * re-verification always re-notifies; it is SET for events that fire from retries/sweeps
 * (offer/payment/payout/anomaly) so the same event posts at most once.
 */
import { formatIDR } from '@lintas/types';

export interface SystemNotice { body: string; dedupKey?: string }

const lane = (o: string | null, d: string | null) => `${o ?? '—'} → ${d ?? '—'}`;
const trucksLabel = (n: number) => (n > 1 ? `${n} trucks` : '1 trucks');

/** A new offer to a carrier (rank 0) or a cascade "cascade" (rank > 0). Deduped per (order, rank)
 *  — a cascade re-offer to the same carrier at a later rank is a distinct, notifiable event. */
export function noticeOffer(orderId: string, originKota: string | null, destKota: string | null, trucksNeeded: number, rank: number): SystemNotice {
  const route = lane(originKota, destKota);
  const body = rank > 0
    ? `Order cascaded to you: ${route} (${trucksLabel(trucksNeeded)}). The previous carrier did not take it. Respond quickly before time runs out.`
    : `New order received: ${route} (${trucksLabel(trucksNeeded)}). Respond before time runs out.`;
  return { body, dedupKey: `offer:${orderId}:r${rank}` };
}

/** Customer paid an order — money is on its way (no amount/split disclosed here). */
export function noticeCustomerPaid(orderId: string, originKota: string | null, destKota: string | null): SystemNotice {
  return { body: `Customer has paid for order ${lane(originKota, destKota)}. Funds will be sent to you soon.`, dedupKey: `paid:${orderId}` };
}

/** Carrier payout disbursed — the carrier's OWN payout figure ONLY (never the gross/commission split). */
export function noticePayoutPaid(orderId: string, originKota: string | null, destKota: string | null, payoutAmount: bigint): SystemNotice {
  return { body: `${formatIDR(payoutAmount)} for order ${lane(originKota, destKota)} has been transferred to your account.`, dedupKey: `payout:${orderId}` };
}

/** Carrier verification result (no dedupKey — confirm/reject is state-machine-guarded once-only). */
export function noticeCarrierVerification(verified: boolean, reason?: string | null): SystemNotice {
  return verified
    ? { body: 'Your carrier account is verified. You can now receive orders.' }
    : { body: `Carrier verification did not pass${reason ? `: ${reason}` : ''}. Fix the data, then submit again.` };
}

/** Truck (bodong) verification result. Carries the plate for context (a plate is not PII). */
export function noticeTruckVerification(plate: string | null, verified: boolean): SystemNotice {
  const p = plate ?? 'your truck';
  return verified
    ? { body: `Truck ${p} is verified and ready to appear.` }
    : { body: `Truck ${p} was rejected: chassis number does not match the STNK. Fix the data, then submit again.` };
}

/** Driver verification result. Carries the driver NAME (name-only, never a phone — 1.7). */
export function noticeDriverVerification(name: string | null, verified: boolean): SystemNotice {
  const n = name ?? 'your driver';
  return verified
    ? { body: `Driver ${n} is verified and can be assigned.` }
    : { body: `Driver ${n} was rejected: data is incomplete (KTP/SIM/responsible person). Complete it, then submit again.` };
}

/** Anomaly "perlu dicek" — the in-app escalation copy, deduped per (shipment, reason) so the
 *  15-minute re-scan can't re-notify. `message` is the already name-safe `anomalyMessage` text. */
export function noticeAnomaly(shipmentId: string, reason: string, message: string): SystemNotice {
  return { body: `Needs check: ${message}`, dedupKey: `anomaly:${shipmentId}:${reason}` };
}
