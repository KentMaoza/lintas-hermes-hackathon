/**
 * Per-call vendor cost meter. The all-in vendor cost per shipment is a number to
 * model from day one (strategy §10, DATA-MODEL §4), so every wrapper records an
 * estimated cost through here. M0 logs; a later milestone can persist + attribute
 * per shipment by swapping the sink.
 */
import { logger } from '@/lib/log';

export type VendorName = 'whatsapp' | 'maps' | 'gps' | 'storage' | 'llm' | 'voice' | 'geocode' | 'nvidia' | 'stripe';

export interface CostEvent {
  vendor: VendorName;
  op: string;
  costRupiah: number; // estimated, integer rupiah
  ref?: string; // shipment/order id for per-shipment attribution
  at: string; // ISO timestamp
}

type Sink = (event: CostEvent) => void;

const costLog = logger('cost');
// Default sink: a structured per-call cost line. Swap via setCostSink to persist + attribute
// per shipment (a `vendor_costs` table) — the structured fields (vendor/op/costRupiah/ref) are
// already the columns that read would want.
let sink: Sink = (e) =>
  costLog.info({ vendor: e.vendor, op: e.op, costRupiah: e.costRupiah, ref: e.ref }, 'vendor cost');

/** Swap the cost sink, e.g. to persist + attribute cost per shipment. */
export function setCostSink(next: Sink): void {
  sink = next;
}

export function recordCost(event: Omit<CostEvent, 'at'>): void {
  sink({ ...event, at: new Date().toISOString() });
}
