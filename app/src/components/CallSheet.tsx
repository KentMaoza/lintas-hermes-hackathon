'use client';

import { useEffect, useRef, useState, useCallback } from 'react';
import type { IAgoraRTCClient, IMicrophoneAudioTrack, IAgoraRTCRemoteUser } from 'agora-rtc-sdk-ng';
import type { CallConnect, CallOutcome } from '@/app/calling/actions';

/**
 * The in-call sheet (voice calling, V4). A fixed overlay with the elapsed timer + mute / speaker /
 * hang-up. The heavy Agora SDK is loaded lazily via a runtime `import()` ONLY in live mode, so it's
 * a separate chunk that the dashboard's first load never pulls (like Leaflet/TrackMap). In dev/stub
 * mode (`appId === 'stub-app-id'`) NO SDK loads — the sheet shows a clear "mode dev — tidak
 * tersambung" state so the call flow + history stay testable without an Agora account or a mic.
 * NAME-only (the title is a name); the App Certificate is never here (the client only gets the token).
 */
type Phase = 'stub' | 'calling' | 'connected' | 'reconnecting' | 'failed' | 'ended';

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

export function CallSheet({
  connect, title, incoming = false, onEnd,
}: {
  connect: CallConnect;
  title: string;
  /** True when this sheet is the callee who already answered (connected from the start). */
  incoming?: boolean;
  /** Parent: record the server-side endCall for `outcome`, then close the sheet. */
  onEnd: (outcome: CallOutcome) => void | Promise<void>;
}) {
  const stub = connect.appId === 'stub-app-id';
  const [phase, setPhase] = useState<Phase>(stub ? 'stub' : incoming ? 'connected' : 'calling');
  const [elapsed, setElapsed] = useState(0);
  const [muted, setMuted] = useState(false);
  const [loud, setLoud] = useState(false);

  const clientRef = useRef<IAgoraRTCClient | null>(null);
  const micRef = useRef<IMicrophoneAudioTrack | null>(null);
  const remoteRef = useRef<IAgoraRTCRemoteUser[]>([]);
  const connectedEverRef = useRef(stub || incoming);
  const endedRef = useRef(false);

  // Elapsed timer — runs only while actually connected (not in stub, which never connects).
  useEffect(() => {
    if (phase !== 'connected') return;
    const id = setInterval(() => setElapsed((e) => e + 1), 1000);
    return () => clearInterval(id);
  }, [phase]);

  const teardown = useCallback(async () => {
    try { micRef.current?.close(); } catch { /* already closed */ }
    try { await clientRef.current?.leave(); } catch { /* already left */ }
    micRef.current = null;
    clientRef.current = null;
    remoteRef.current = [];
  }, []);

  // LIVE only: join the channel + publish the mic. Stub does nothing (the dev banner renders).
  useEffect(() => {
    if (stub) return;
    let cancelled = false;
    (async () => {
      try {
        const AgoraRTC = (await import('agora-rtc-sdk-ng')).default;
        if (cancelled) return;
        const client = AgoraRTC.createClient({ mode: 'rtc', codec: 'vp8' });
        clientRef.current = client;
        client.on('user-published', async (user, mediaType) => {
          try { await client.subscribe(user, mediaType); } catch { return; }
          if (mediaType === 'audio') {
            user.audioTrack?.play();
            user.audioTrack?.setVolume(loud ? 400 : 100);
            remoteRef.current = [...remoteRef.current.filter((u) => u.uid !== user.uid), user];
            connectedEverRef.current = true;
            if (!endedRef.current) setPhase('connected'); // remote audio arrived → "calling" flips to "connected"
          }
        });
        client.on('connection-state-change', (cur) => {
          if (cancelled || endedRef.current) return;
          if (cur === 'RECONNECTING') setPhase('reconnecting');
          else if (cur === 'CONNECTED') setPhase((p) => (p === 'reconnecting' ? 'connected' : p));
        });
        await client.join(connect.appId, connect.channel, connect.token, connect.uid);
        const mic = await AgoraRTC.createMicrophoneAudioTrack();
        if (cancelled) { mic.close(); return; }
        micRef.current = mic;
        await client.publish([mic]);
        if (incoming && !endedRef.current) setPhase('connected'); // callee already answered
      } catch {
        if (!cancelled && !endedRef.current) setPhase('failed');
      }
    })();
    return () => { cancelled = true; void teardown(); };
    // run once on mount; connect is stable for this sheet instance
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function toggleMute() {
    const next = !muted;
    setMuted(next);
    void micRef.current?.setMuted(next);
  }
  function toggleLoud() {
    const next = !loud;
    setLoud(next);
    for (const u of remoteRef.current) u.audioTrack?.setVolume(next ? 400 : 100);
  }
  async function hangUp() {
    if (endedRef.current) return;
    endedRef.current = true;
    await teardown();
    setPhase('ended');
    // The server reconciles the true outcome from answeredAt; this is our best local guess:
    // a connected call → ended; an outgoing call no one answered → missed; a join failure → failed.
    const outcome: CallOutcome = phase === 'failed' ? 'failed' : connectedEverRef.current ? 'ended' : 'missed';
    await onEnd(outcome);
  }

  const phaseLabel =
    phase === 'stub' ? 'Dev mode — call is not connected'
      : phase === 'calling' ? 'Calling...'
      : phase === 'reconnecting' ? 'Reconnecting...'
      : phase === 'failed' ? 'Call failed'
      : phase === 'ended' ? 'Call ended'
      : mmss(elapsed);

  return (
    <div
      role="dialog"
      aria-label={`Voice call with ${title}`}
      style={{
        position: 'fixed', inset: 0, zIndex: 1100, display: 'flex', flexDirection: 'column',
        alignItems: 'center', justifyContent: 'center', gap: 18,
        background: 'rgba(30,21,19,0.92)', color: 'var(--paper, #F5F3EF)', padding: 24,
      }}
    >
      <div style={{ textAlign: 'center' }}>
        <div style={{ fontSize: 13, opacity: 0.7, letterSpacing: '0.04em', textTransform: 'uppercase' }}>Voice call</div>
        <div style={{ fontFamily: 'var(--disp)', fontSize: 26, fontWeight: 700, margin: '6px 0' }}>{title}</div>
        <div style={{ fontFamily: 'var(--mono)', fontSize: phase === 'connected' ? 34 : 18, opacity: phase === 'connected' ? 1 : 0.85 }}>
          {phaseLabel}
        </div>
        {phase === 'stub' && (
          <p style={{ maxWidth: 320, fontSize: 13, opacity: 0.7, margin: '10px auto 0' }}>
            There is no real audio in dev mode (AGORA_LIVE is not active). Close to end — call history is still recorded.
          </p>
        )}
      </div>

      <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
        <CircleBtn label={muted ? 'Unmute' : 'Mute'} icon={muted ? '🔇' : '🎙️'} active={muted} disabled={stub || phase === 'failed'} onClick={toggleMute} />
        <CircleBtn label={loud ? 'Speaker on' : 'Speaker'} icon="🔊" active={loud} disabled={stub || phase === 'failed'} onClick={toggleLoud} />
        <CircleBtn label="End" icon="📵" danger onClick={hangUp} />
      </div>
    </div>
  );
}

function CircleBtn({
  label, icon, onClick, active, danger, disabled,
}: {
  label: string; icon: string; onClick: () => void; active?: boolean; danger?: boolean; disabled?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      style={{
        display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6,
        background: 'transparent', border: 'none', cursor: disabled ? 'default' : 'pointer',
        color: 'inherit', opacity: disabled ? 0.4 : 1,
      }}
    >
      <span style={{
        width: 60, height: 60, borderRadius: '50%', display: 'grid', placeItems: 'center', fontSize: 24,
        background: danger ? 'var(--stop, #DC5028)' : active ? 'var(--amber, #F96E43)' : 'rgba(255,255,255,0.16)',
      }}>{icon}</span>
      <span style={{ fontSize: 12 }}>{label}</span>
    </button>
  );
}
