import { formatIDRString } from '@lintas/types';
import { payoutStateLabel } from '@/lib/settlement';
import type { CarrierPayout } from '@/lib/settlement-repo';

/** Read-only carrier payout view (money out is ops-driven; the carrier just sees status). */
export function CarrierPayouts({ payouts }: { payouts: CarrierPayout[] }) {
  if (payouts.length === 0) return null;
  return (
    <div className="wrap" style={{ maxWidth: 720 }}>
      <div style={{ padding: '8px 0' }}>
        <h3 className="sectit">Your payments</h3>
      </div>
      {payouts.map((p) => (
        <div key={p.payoutId} className="card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 }}>
          <div>
            <b>{p.originKota ?? '—'} → {p.destKota ?? '—'}</b>
            <div className="note">
              {payoutStateLabel(p.state)}
              {/* A payout only exists once the customer has paid (#4). When it's PENDING (not
                  held for a dispute), reassure the carrier the money is in and on its way (Wave 5).
                  A held payout shows only the dispute label — no "on its way" during a dispute. */}
              {p.state === 'pending' ? ' · customer funds have been received' : ''}
            </div>
          </div>
          <span style={{ fontFamily: 'var(--mono)', fontWeight: 700 }}>{formatIDRString(p.amount)}</span>
        </div>
      ))}
    </div>
  );
}
