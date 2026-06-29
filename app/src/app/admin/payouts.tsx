'use client';

import { useState, useTransition } from 'react';
import { formatIDRString } from '@lintas/types';
import { payoutStateLabel } from '@/lib/settlement';
import { scorePercentLabel } from '@/lib/reputation';
import type { OpsPayout } from '@/lib/settlement-repo';
import { disbursePayoutAction, holdPayoutAction, resolvePayoutAction } from './actions';

type Action = (id: string) => Promise<{ ok: true; data: void } | { ok: false; error: string }>;

/** Ops payout queue: manual disburse (gated on customer_paid, #4) + dispute hold/resolve. */
export function PayoutOps({ payouts }: { payouts: OpsPayout[] }) {
  return (
    <div className="wrap" style={{ maxWidth: 780 }}>
      <div style={{ padding: '16px 0 8px' }}>
        <h3 className="sectit">Payouts</h3>
      </div>
      {payouts.length === 0 ? (
        <div className="card"><p className="note">No payouts are waiting. Payouts appear after the customer pays.</p></div>
      ) : (
        payouts.map((p) => <PayoutCard key={p.payoutId} p={p} />)
      )}
    </div>
  );
}

function PayoutCard({ p }: { p: OpsPayout }) {
  const [pending, start] = useTransition();
  const [state, setState] = useState(p.state);
  const [msg, setMsg] = useState('');

  function run(fn: Action, okMsg: string, next: string) {
    start(async () => {
      const r = await fn(p.payoutId);
      if (r.ok) { setState(next); setMsg(okMsg); }
      else setMsg('Failed: ' + r.error);
    });
  }

  if (state === 'paid') {
    return <div className="card"><b>{p.carrierName}</b> · <span className="pill">✓ Paid out</span> · {formatIDRString(p.amount)}</div>;
  }
  return (
    <div className="card">
      <div className="card-header">
        <h3 className="card-title">{p.carrierName}</h3>
        <span style={{ fontFamily: 'var(--mono)', fontWeight: 700 }}>{formatIDRString(p.amount)}</span>
      </div>
      <p className="note" style={{ margin: '4px 0 12px' }}>
        {p.originKota ?? '—'} → {p.destKota ?? '—'} · Bank {p.bank ?? '—'} {p.acctNo ?? ''} · {payoutStateLabel(state)}
        {' · '}Reliability {scorePercentLabel(p.carrierScore)}
      </p>
      {msg && <div className="hint" style={{ marginBottom: 10 }}>{msg}</div>}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {state === 'pending' && <button className="btn" disabled={pending} onClick={() => run(disbursePayoutAction, 'Paid out.', 'paid')}>Pay out manually</button>}
        {state === 'pending' && <button className="btn ghost" disabled={pending} onClick={() => run(holdPayoutAction, 'Held for dispute.', 'held')}>Hold for dispute</button>}
        {state === 'held' && <button className="btn" disabled={pending} onClick={() => run(resolvePayoutAction, 'Dispute resolved, paid out.', 'paid')}>Release &amp; pay out</button>}
      </div>
      <p className="note" style={{ marginTop: 10 }}>
        Automated payout is waiting on the funds-structure decision (escrow vs principal — DECISIONS 1.6). For now it is manual, and only after the customer pays.
      </p>
    </div>
  );
}
