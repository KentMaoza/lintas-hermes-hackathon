'use client';

import dynamic from 'next/dynamic';
import { useState, useTransition } from 'react';
import { callErrorMessage } from '@/lib/call';
import type { CallConnect, CallOutcome, CallStartResult, CallActionResult } from '@/app/calling/actions';

// The sheet (and the Agora SDK it lazy-loads) is client-only and pulled only when a call opens.
const CallSheet = dynamic(() => import('./CallSheet').then((m) => m.CallSheet), { ssr: false });

/**
 * The "Call" affordance for ONE conversation (V4). `start`/`end` are bound server actions
 * supplied per surface (carrier↔driver / carrier↔customer / driver / customer). On tap it starts a
 * call (mints a token, creates the ringing CallLog) and opens the in-call sheet; the sheet's hang-up
 * records the outcome via `end`. NAME-only (the title is a name).
 */
export function OutgoingCallButton({
  title, start, end, onEnded, small,
}: {
  title: string;
  start: () => Promise<CallStartResult>;
  end: (callId: string, outcome: CallOutcome) => Promise<CallActionResult>;
  /** Fired after a call ends (so the surface can refresh its inline call history). */
  onEnded?: () => void;
  small?: boolean;
}) {
  const [connect, setConnect] = useState<CallConnect | null>(null);
  const [pending, startT] = useTransition();
  const [err, setErr] = useState('');

  function onCall() {
    startT(async () => {
      const r = await start();
      if (!r.ok) { setErr(callErrorMessage(r.error)); return; }
      setErr(''); setConnect(r.call);
    });
  }

  return (
    <>
      <button className={`btn ghost${small ? ' sm' : ''}`} disabled={pending} onClick={onCall} aria-label={`Call ${title}`}>
        {pending ? 'Connecting...' : '📞 Call'}
      </button>
      {err && <span className="note" style={{ marginLeft: 8 }}>{err}</span>}
      {connect && (
        <CallSheet
          connect={connect}
          title={title}
          onEnd={async (o) => { await end(connect.callId, o); setConnect(null); onEnded?.(); }}
        />
      )}
    </>
  );
}
