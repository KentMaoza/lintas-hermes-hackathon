'use client';

import { useState, useTransition, useRef, useEffect, useCallback, type ReactNode, type ChangeEvent } from 'react';
import { messagingErrorMessage, IMAGE_MESSAGE_LABEL, type SenderRole } from '@/lib/messaging';
import { callSummaryLabel } from '@/lib/call';
import { OutgoingCallButton } from './OutgoingCallButton';
import type { CallStartResult, CallActionResult, CallOutcome, CallView } from '@/app/calling/actions';

export interface MessageView { id: string; senderRole: string; senderName: string; body: string; sentAt: string; mine?: boolean; imageRef?: string | null; imageUrl?: string | null }

/** Mint a presigned PUT for a chat image (bound per surface — session for carrier/customer, join
 *  code for the driver). Returns the SERVER-minted ref; with storage stubbed there's no presignedUrl
 *  (the message renders as a chip). Absent → the surface keeps the old client-stub chip behavior. */
export type ChatImageUpload = (contentType: string) => Promise<{ ok: boolean; ref?: string; presignedUrl?: string; error?: string } | null>;
export interface ThreadView { threadId: string; kind: string; otherName: string; closed: boolean; messages: MessageView[]; unread: number; presence?: { online: boolean; label: string | null } | null }

/** Optional voice-call binding for a thread (V4/V5) — bound start/end/history actions per surface. */
export interface ChatCall {
  title: string;
  start: () => Promise<CallStartResult>;
  end: (callId: string, outcome: CallOutcome) => Promise<CallActionResult>;
  history: () => Promise<CallView[]>;
}

const fmtTime = (iso: string) => {
  try { return new Date(iso).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Makassar' }); }
  catch { return ''; }
};

// WITA (UTC+8) day grouping for the WhatsApp-style day pills (Slice 4) — fixed offset, deterministic.
const WITA_OFFSET_MS = 8 * 60 * 60 * 1000;
const witaKey = (ms: number) => { const w = new Date(ms + WITA_OFFSET_MS); return `${w.getUTCFullYear()}-${w.getUTCMonth()}-${w.getUTCDate()}`; };
const BULAN_SINGKAT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayLabel = (ms: number, now: number) => {
  if (witaKey(ms) === witaKey(now)) return 'Today';
  if (witaKey(ms) === witaKey(now - 86400000)) return 'Yesterday';
  const w = new Date(ms + WITA_OFFSET_MS);
  // "8 Jun 2026" (Bahasa month, not the numeric 8/6/2026 — the deferred LOW-B from the 2026-06-10 /qa).
  return `${w.getUTCDate()} ${BULAN_SINGKAT[w.getUTCMonth()]} ${w.getUTCFullYear()}`;
};

/**
 * A WhatsApp-like in-app thread (M10). Name-only, in-app only. `send`/`reload` are bound server
 * actions supplied per surface (carrier↔driver / carrier↔customer); `myRole` aligns the bubbles.
 * Empty / loading / send-failed / closed are first-class states.
 */
export function ChatThread({
  initial, myRole, send, reload, title, call, uploadImage, variant = 'card',
}: {
  initial: ThreadView;
  myRole: SenderRole;
  send: (body: string, imageRef?: string | null) => Promise<{ ok: boolean; error?: string }>;
  reload: () => Promise<ThreadView | null>;
  title?: string;
  call?: ChatCall;
  uploadImage?: ChatImageUpload;
  /** 'card' (default) embeds inline as a card (/supir, /kirim); 'fill' fills a flex pane edge-to-edge
   *  with an internally-scrolling thread + a pinned composer (the desktop 2-pane convo). */
  variant?: 'card' | 'fill';
}) {
  const fill = variant === 'fill';
  const [view, setView] = useState<ThreadView>(initial);
  const [text, setText] = useState('');
  // Staged image (A3): the SERVER-minted ref (uploaded via a presigned PUT when `uploadImage` is
  // bound) + the picked filename for the strip. With storage stubbed (or no `uploadImage` bound) the
  // ref is a `stub://` ref and the message renders as a "📷 Foto" chip.
  const [pendingImage, setPendingImage] = useState<{ ref: string; name: string } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState('');
  const [calls, setCalls] = useState<CallView[]>([]);
  const endRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Load the call history (V5) when this thread has a call binding; refresh after a call ends.
  const refreshCalls = useCallback(() => {
    if (!call) return;
    void call.history().then(setCalls).catch(() => { /* non-fatal — history is best-effort */ });
  }, [call]);
  useEffect(() => { refreshCalls(); }, [refreshCalls]);

  // Merge messages + finished calls into one time-ordered timeline (WhatsApp-style inline history).
  const finishedCalls = calls.filter((c) => c.state !== 'ringing' && c.state !== 'answered');
  const timeline = [
    ...view.messages.map((m) => ({ kind: 'msg' as const, at: new Date(m.sentAt).getTime(), m })),
    ...finishedCalls.map((c) => ({ kind: 'call' as const, at: new Date(c.endedAt ?? c.startedAt).getTime(), c })),
  ].sort((a, b) => a.at - b.at);

  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }); }, [view.messages.length, finishedCalls.length]);

  async function onPickImage(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    e.target.value = ''; // allow re-picking the same file
    if (!f) return;
    const name = f.name.slice(0, 40);
    if (uploadImage) {
      // Mint a server ref → PUT the bytes to R2 → stage the ref. (Storage stubbed: no presignedUrl,
      // so we stage the stub ref directly and the bubble shows a chip.)
      setUploading(true); setMsg('');
      try {
        const r = await uploadImage(f.type);
        if (!r || !r.ok || !r.ref) { setMsg(messagingErrorMessage(r?.error ?? 'unknown_error')); return; }
        if (r.presignedUrl) {
          const res = await fetch(r.presignedUrl, { method: 'PUT', body: f, headers: { 'Content-Type': f.type } });
          if (!res.ok) { setMsg('Failed to upload photo. Try again.'); return; }
        }
        setPendingImage({ ref: r.ref, name });
      } catch { setMsg('Failed to upload photo. Try again.'); }
      finally { setUploading(false); }
      return;
    }
    // No `uploadImage` bound (untouched surface): a client-stub ref → chip only, no real upload.
    const ref = `stub://chat/${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    setPendingImage({ ref, name });
  }

  function onSend() {
    const body = text.trim();
    const img = pendingImage?.ref ?? null;
    if ((!body && !img) || view.closed) return;
    start(async () => {
      const r = await send(body, img);
      if (!r.ok) { setMsg(messagingErrorMessage(r.error ?? '')); return; }
      setText(''); setPendingImage(null); setMsg('');
      const next = await reload();
      if (next) setView(next);
    });
  }

  return (
    <div className={fill ? 'chatfill' : 'card'} style={fill ? undefined : { marginBottom: 10 }}>
      <div className="card-header" style={fill ? { padding: '12px 14px', margin: 0, borderBottom: '1px solid var(--line-soft)' } : undefined}>
        <h3 className="card-title">{title ?? 'Messages'}{view.unread > 0 ? ` · ${view.unread} new` : ''}</h3>
        <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          {call && !view.closed && <OutgoingCallButton title={call.title} start={call.start} end={call.end} onEnded={refreshCalls} small />}
          {/* Only show the counterpart pill when the title doesn't already name them (avoids the
              duplicate "Driver: X … X"); a generic title like "Pesan" still gets the name pill. */}
          {view.otherName && !(title ?? '').includes(view.otherName) && <span className="tag">{view.otherName}</span>}
        </span>
      </div>

      {/* Counterpart coarse presence (Slice 3) — carrier↔customer only; never on the system channel. */}
      {view.presence?.label && (
        <div className="note" style={{ margin: fill ? '6px 14px 0' : '-2px 0 6px', fontSize: 12, color: view.presence.online ? 'var(--go)' : 'var(--muted)', display: 'flex', alignItems: 'center', gap: 6 }}>
          {view.presence.online && <span aria-hidden style={{ width: 8, height: 8, borderRadius: '50%', background: 'var(--go)', display: 'inline-block' }} />}
          {view.presence.label}
        </div>
      )}

      <div className="thread" style={fill ? { flex: 1, minHeight: 0, overflowY: 'auto', padding: '10px 14px' } : { maxHeight: 360, overflowY: 'auto', padding: '8px 2px' }}>
        {timeline.length === 0 ? (
          <p className="note" style={{ margin: 0 }}>
            {view.closed ? 'No messages yet.' : 'No messages yet. Start the conversation below.'}
          </p>
        ) : (() => {
          const now = Date.now();
          const isGroup = view.kind === 'fleet_group';
          const out: ReactNode[] = [];
          let prevDay = '';
          for (const item of timeline) {
            const dk = witaKey(item.at);
            if (dk !== prevDay) { out.push(<div key={`d-${dk}`} className="daypill">{dayLabel(item.at, now)}</div>); prevDay = dk; }
            if (item.kind === 'call') {
              // A finished call renders as a centered system line (📞 3 mnt · 14:20 / 📞 Missed).
              out.push(<div key={`call-${item.c.id}`} className="sysline">{callSummaryLabel(item.c.state, item.c.durationSec)} · {fmtTime(item.c.endedAt ?? item.c.startedAt)}</div>);
              continue;
            }
            const m = item.m;
            // Align by the server `mine` flag when present (a fleet_group has many senders sharing
            // senderRole='driver' — the role can't tell them apart); fall back to role for 1:1 threads.
            const mine = m.mine ?? (m.senderRole === myRole);
            // In the group, name an incoming bubble's sender (1.7 name-only — never a phone); 1:1 threads
            // need no name (the header already names the counterpart).
            const showName = isGroup && !mine;
            // WhatsApp-style bubble: sent = AMBER with a top-right tail, incoming = light with a
            // top-left tail; the timestamp floats inside the bubble.
            out.push(
              <div key={m.id} className={`bub ${mine ? 'out' : 'in'}`}>
                {showName && <span className="bn">{m.senderName}</span>}
                {m.imageUrl
                  ? <a href={m.imageUrl} target="_blank" rel="noopener noreferrer">
                      {/* eslint-disable-next-line @next/next/no-img-element -- signed R2 URL, dynamic host; next/image optimization can't sign/cache it */}
                      <img src={m.imageUrl} alt={IMAGE_MESSAGE_LABEL} style={{ maxWidth: 200, maxHeight: 220, borderRadius: 10, display: 'block', marginBottom: 4 }} />
                    </a>
                  : m.imageRef && <span className="bimg">{IMAGE_MESSAGE_LABEL}</span>}
                {m.body}<span className="bt">{fmtTime(m.sentAt)}</span>
              </div>,
            );
          }
          return out;
        })()}
        <div ref={endRef} />
      </div>

      {msg && <div className="hint" style={{ margin: fill ? '6px 14px' : '6px 0' }}>{msg}</div>}

      {view.closed ? (
        <div className="note" style={{ margin: fill ? '10px 14px' : '8px 0 0' }}>
          {view.kind === 'system' ? 'Official message from Lintas. No reply needed.' : 'Conversation closed.'}
        </div>
      ) : (
        <div style={fill ? { padding: '10px 14px', borderTop: '1px solid var(--line-soft)' } : { marginTop: 8 }}>
          {pendingImage && (
            <div className="composer-staged">
              <span>📷 {pendingImage.name}</span>
              <button type="button" onClick={() => setPendingImage(null)} aria-label="Cancel photo">✕</button>
            </div>
          )}
          <div className="composer">
            <input type="file" accept="image/*" ref={fileRef} style={{ display: 'none' }} onChange={onPickImage} />
            <button type="button" className="composer-add" onClick={() => fileRef.current?.click()} disabled={pending || uploading} aria-label="Add photo">{uploading ? '…' : '+'}</button>
            <input
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') onSend(); }}
              placeholder={pendingImage ? 'Add a caption (optional)...' : 'Write a message...'}
              disabled={pending}
            />
            <button className="sendbtn" disabled={pending || uploading || !(text.trim() || pendingImage)} onClick={onSend} aria-label="Send">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 2 11 13M22 2l-7 20-4-9-9-4z" /></svg>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
