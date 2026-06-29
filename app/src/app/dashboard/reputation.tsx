import { scorePercentLabel } from '@/lib/reputation';
import type { ReputationView } from '@/lib/reputation-repo';

/**
 * The carrier's own reliability score (M7) — the discoverability flywheel made
 * visible: every on-time, tracked load raises where they rank to customers; late
 * loads + disputes lower it. Read-only (the score is COMPUTED from completed loads,
 * never set by hand — DECISIONS 2.8). "Baru" until the first completed load, never a
 * faked number — mirroring the promise customers see in sourcing.
 */
export function CarrierReputation({ reputation }: { reputation: ReputationView }) {
  const { score, completedLoads, counts } = reputation;
  const isNew = score == null;
  return (
    <div className="wrap" style={{ maxWidth: 720 }}>
      <div style={{ padding: '16px 0 8px' }}>
        <h3 className="sectit">Your reliability</h3>
      </div>
      <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}>
          <div>
            <div style={{ fontFamily: 'var(--disp)', fontSize: 30, fontWeight: 700, lineHeight: 1 }}>
              {scorePercentLabel(score)}
            </div>
            <div className="note" style={{ marginTop: 4 }}>
              {isNew ? 'No history yet' : `reliability · from ${completedLoads} completed shipments`}
            </div>
          </div>
          {!isNew && <span className="pill">Calculated automatically</span>}
        </div>

        {counts.length > 0 && (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 14 }}>
            {counts.map((c) => (
              <span key={c.type} className="tag">{c.label} ×{c.count}</span>
            ))}
          </div>
        )}

        <p className="note" style={{ marginTop: 14 }}>
          {isNew
            ? 'Complete your first shipment to start building a score. For customers, a new carrier is marked "New" instead of receiving a made-up score.'
            : 'Every on-time and tracked shipment improves your customer ranking. Delays or disputes lower it.'}
        </p>
      </div>
    </div>
  );
}
