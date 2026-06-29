import type { ReactNode } from 'react';
import type { PilotMetrics } from '@/lib/metrics-repo';

/**
 * Read-only "Pilot metrics" panel (monitoring Item 2). Renders the DECISIONS-1.1 acceptance metrics +
 * lifecycle/settlement health from data the app already stores. Server component (no interactivity);
 * admin-gated by the page. No PII — counts + durations only.
 */

const ORDER_STATE_LABEL: Record<string, string> = {
  sourcing: 'Sourcing fleet',
  awaiting_acceptance: 'Awaiting acceptance',
  dispatched: 'Dispatched',
  in_transit: 'In transit',
  delivered: 'Delivered',
  settled: 'Settled',
  disputed: 'Disputed',
  cancelled: 'Cancelled',
};
const FUNNEL: string[] = ['sourcing', 'awaiting_acceptance', 'dispatched', 'in_transit', 'delivered', 'settled', 'disputed', 'cancelled'];

const gridStyle = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10, marginTop: 8 } as const;

function num(n: number | null, suffix = ''): string {
  return n === null ? '—' : `${n}${suffix}`;
}
function secsLabel(s: number | null): string {
  if (s === null) return '—';
  return s < 90 ? `${s} sec` : `${Math.round(s / 60)} min`;
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div style={{ padding: '12px 14px', background: '#fff', borderRadius: 10, border: '1px solid rgba(30,21,19,0.08)' }}>
      <div style={{ fontSize: 22, fontWeight: 700, lineHeight: 1.1 }}>{value}</div>
      <div style={{ fontSize: 13, opacity: 0.7, marginTop: 4 }}>{label}</div>
      {hint ? <div style={{ fontSize: 11, opacity: 0.5, marginTop: 2 }}>{hint}</div> : null}
    </div>
  );
}

function SectionTitle({ children }: { children: ReactNode }) {
  return <h3 style={{ fontSize: 14, margin: '18px 0 0', opacity: 0.8 }}>{children}</h3>;
}

export function PilotMetricsPanel({ data }: { data: PilotMetrics }) {
  const o = data.offers;
  return (
    <div className="wrap" style={{ maxWidth: 760 }}>
      <div className="card" style={{ marginTop: 24 }}>
        <h2 className="title">Pilot metrics</h2>
        <p className="lede" style={{ marginBottom: 0 }}>Calculated automatically from Lintas data — not third-party analytics.</p>

        <SectionTitle>Acceptance hinge — the core pilot question</SectionTitle>
        <div style={gridStyle}>
          <Stat label="Accept rate" value={num(o.acceptRatePct, '%')} hint={`${o.accepted} accepted · ${o.declined} declined · ${o.timedOut} timed out`} />
          <Stat label="Median accept time" value={secsLabel(o.medianAcceptSec)} hint="from offer sent" />
          <Stat label="Average cascade" value={num(data.cascade.avgOffersPerOrder)} hint={`max ${data.cascade.maxOffersOnAnOrder} offers/order`} />
          <Stat label="Total offers" value={String(o.total)} hint={`${o.pending} pending`} />
        </div>

        <SectionTitle>Order ({data.orders.total})</SectionTitle>
        <div style={gridStyle}>
          {FUNNEL.filter((s) => data.orders.byState[s]).map((s) => (
            <Stat key={s} label={ORDER_STATE_LABEL[s] ?? s} value={String(data.orders.byState[s])} />
          ))}
        </div>

        <SectionTitle>Delivery</SectionTitle>
        <div style={gridStyle}>
          <Stat label="Delivered (POD)" value={String(data.delivery.deliveredShipments)} />
          <Stat label="Average transit time" value={num(data.delivery.avgTransitHours, ' hours')} />
          <Stat label="GPS pings / shipment" value={num(data.delivery.avgPingsPerDeliveredShipment)} hint="average per delivered shipment" />
        </div>

        <SectionTitle>Settlement</SectionTitle>
        <div style={gridStyle}>
          <Stat label="Invoices paid" value={`${data.settlement.invoicesPaid} / ${data.settlement.invoicesIssued}`} />
          <Stat label="Average payment time" value={num(data.settlement.avgPaymentLatencyHours, ' hours')} hint="from invoice issued" />
          <Stat label="Payouts sent" value={String(data.settlement.payoutsPaid)} />
          <Stat label="Average payout time" value={num(data.settlement.avgPayoutLatencyHours, ' hours')} hint="from customer payment" />
        </div>
      </div>
    </div>
  );
}
