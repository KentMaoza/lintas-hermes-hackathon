'use client';

import dynamic from 'next/dynamic';
import { useEffect, useRef, useState, useTransition } from 'react';
import type { CallConnect, CallOutcome, CallStartResult, CallActionResult, IncomingCall } from '@/app/calling/actions';

const CallSheet = dynamic(() => import('./CallSheet').then((m) => m.CallSheet), { ssr: false });

const POLL_MS = 4000;

/**
 * The in-app incoming-call ring (V4) — the DERIVED-ON-READ poll (no cron, no outbound push; 1.11).
 * Polls `poll()` every few seconds while the surface is open; when a ringing call where this actor
 * is the callee appears, shows a banner with Jawab / Decline. `answer`/`end` resolve the bound actions
 * for the specific incoming call (the carrier surface routes by `inc.threadKind`). NAME-only.
 */
export function IncomingCallBanner({
  poll, answer, end, title,
}: {
  poll: () => Promise<IncomingCall | null>;
  answer: (inc: IncomingCall) => Promise<CallStartResult>;
  end: (inc: IncomingCall, outcome: CallOutcome) => Promise<CallActionResult>;
  title: (inc: IncomingCall) => string;
}) {
  const [incoming, setIncoming] = useState<IncomingCall | null>(null);
  const [connect, setConnect] = useState<CallConnect | null>(null);
  const [pending, startT] = useTransition();

  // Keep the latest poll fn + in-call flag in refs so the interval subscribes once (a re-created
  // `poll` prop each render must not re-subscribe), and never polls over an active call.
  const pollRef = useRef(poll);
  pollRef.current = poll;
  const inCallRef = useRef(false);
  inCallRef.current = Boolean(connect);

  useEffect(() => {
    let alive = true;
    const tick = async () => {
      if (inCallRef.current) return; // don't ring over an active call
      const inc = await pollRef.current();
      if (alive) setIncoming((prev) => (prev && connectStable(prev, inc) ? prev : inc));
    };
    void tick();
    const id = setInterval(tick, POLL_MS);
    return () => { alive = false; clearInterval(id); };
  }, []);

  if (connect && incoming) {
    return (
      <CallSheet
        connect={connect}
        title={title(incoming)}
        incoming
        onEnd={async (o) => { await end(incoming, o); setConnect(null); setIncoming(null); }}
      />
    );
  }
  if (!incoming) return null;

  const inc = incoming;
  function onJoin() {
    startT(async () => {
      const r = await answer(inc);
      if (r.ok) setConnect(r.call); else setIncoming(null);
    });
  }
  function onReject() {
    startT(async () => { await end(inc, 'declined'); setIncoming(null); });
  }

  return (
    <div
      role="alert"
      style={{
        position: 'fixed', top: 0, left: 0, right: 0, zIndex: 1090,
        display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', justifyContent: 'center',
        padding: '12px 16px', background: 'var(--ink, #1E1513)', color: 'var(--paper, #F5F3EF)',
        boxShadow: '0 4px 16px rgba(0,0,0,0.25)',
      }}
    >
      <span style={{ fontWeight: 700 }}>📞 {inc.fromName} menelepon…</span>
      <span style={{ display: 'flex', gap: 8 }}>
        <button className="btn sm" disabled={pending} onClick={onJoin} style={{ background: 'var(--go, #2E9E5B)', borderColor: 'transparent' }}>Jawab</button>
        <button className="btn ghost sm" disabled={pending} onClick={onReject} style={{ color: 'inherit', borderColor: 'rgba(255,255,255,0.4)' }}>Decline</button>
      </span>
    </div>
  );
}

/** Same ringing call as before? (avoid a needless re-render churn on each identical poll) */
function connectStable(prev: IncomingCall, next: IncomingCall | null): boolean {
  return Boolean(next) && prev.callId === next!.callId;
}
