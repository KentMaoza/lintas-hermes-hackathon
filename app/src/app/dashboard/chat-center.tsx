'use client';

import { useState, useTransition, useEffect, useRef } from 'react';
import { ChatThread, type ThreadView, type ChatCall } from '@/components/ChatThread';
import {
  carrierDriverReload, carrierDriverSend, carrierCustomerReload, carrierCustomerSend, carrierSystemReload,
  carrierGroupReload, carrierGroupChatSend, uploadChatImage,
  type ChatSummary,
} from '@/app/messaging/actions';
import {
  carrierCallDriverStart, carrierCallDriverEnd, carrierDriverCallHistoryAction,
  carrierCallCustomerStart, carrierCallCustomerEnd, carrierCustomerCallHistoryAction,
} from '@/app/calling/actions';

/**
 * The dashboard "Pesan" tab (M10 + Slice 4) — a WhatsApp-style conversation list (color-coded
 * avatar, verified ✓, pinned "Lintas" channel, "You:" preview, timestamp, unread badge) that opens
 * into a thread. Name-only, in-app only. Driver / customer threads chat + call; the Lintas system
 * channel is read-only (no send, no call).
 */

/** Initials for the avatar — drops company prefixes (CV/PT/UD/Tbk), 1–2 letters. */
const initials = (name: string) =>
  name.trim().split(/\s+/).filter((w) => !/^(cv|pt|ud|tbk)\.?$/i.test(w)).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('')
  || name.trim()[0]?.toUpperCase() || '?';

const fmtTime = (iso: string | null) => {
  if (!iso) return '';
  try { return new Date(iso).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Makassar' }); }
  catch { return ''; }
};

const VerifIcon = () => (
  <svg className="verif" width="15" height="15" viewBox="0 0 24 24" fill="currentColor" stroke="none" role="img" aria-label="verified">
    <path d="M12 2l2.4 1.8 3-.2 1 2.8 2.5 1.6-.9 2.9.9 2.9-2.5 1.6-1 2.8-3-.2L12 22l-2.4-1.8-3 .2-1-2.8L3.1 16l.9-2.9-.9-2.9 2.5-1.6 1-2.8 3 .2z" />
    <path d="M9 12l2 2 4-4" stroke="#fff" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export function ChatCenter({ initial }: { initial: ChatSummary[] }) {
  const [list, setList] = useState(initial);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<{ entry: ChatSummary; view: ThreadView } | null>(null);
  const [pending, start] = useTransition();
  const [err, setErr] = useState('');

  // The Lintas system channel is READ-ONLY (one-directional) — no send, no call. Its closed:true
  // view hides the composer; this send is never invoked (the input isn't rendered).
  const systemReadOnlySend = async (_b: string) => ({ ok: false as const, error: 'thread_closed' });
  const bind = (e: ChatSummary) =>
    e.kind === 'system' ? { load: () => carrierSystemReload(), send: systemReadOnlySend }
    : e.kind === 'fleet_group' ? { load: () => carrierGroupReload(), send: (b: string, img?: string | null) => carrierGroupChatSend(b, img) }
    : e.kind === 'carrier_driver' ? { load: () => carrierDriverReload(e.key), send: (b: string, img?: string | null) => carrierDriverSend(e.key, b, img) }
    : { load: () => carrierCustomerReload(e.key), send: (b: string, img?: string | null) => carrierCustomerSend(e.key, b, img) };

  // Voice is 1:1 only (D5) — the system channel + the Group armada have no call button.
  const callBind = (e: ChatSummary): ChatCall | undefined =>
    e.kind === 'carrier_driver' ? { title: e.otherName, start: () => carrierCallDriverStart(e.key), end: (id, o) => carrierCallDriverEnd(e.key, id, o), history: () => carrierDriverCallHistoryAction(e.key) }
    : e.kind === 'carrier_customer' ? { title: e.otherName, start: () => carrierCallCustomerStart(e.key), end: (id, o) => carrierCallCustomerEnd(e.key, id, o), history: () => carrierCustomerCallHistoryAction(e.key) }
    : undefined;

  function openConvo(e: ChatSummary) {
    start(async () => {
      const v = await bind(e).load();
      if (!v) { setErr('Conversation is not available yet.'); return; }
      setErr('');
      setOpen({ entry: e, view: v });
      setList((l) => l.map((x) => (x.kind === e.kind && x.key === e.key ? { ...x, unread: 0 } : x))); // opened = read
    });
  }

  // Cross-tab "Chat driver" (Wave 3): a job card on the Dashboard tab dispatches this event; the
  // DashboardShell switches to Pesan and this opens the driver's standing convo. Decoupled (no prop
  // threading across the shell's chat/children split). Reads the latest list via a ref.
  const listRef = useRef(list);
  listRef.current = list;
  useEffect(() => {
    const onOpen = (ev: Event) => {
      const driverId = (ev as CustomEvent<{ driverId: string }>).detail?.driverId;
      if (!driverId) return;
      const row = listRef.current.find((e) => e.kind === 'carrier_driver' && e.key === driverId);
      if (row) openConvo(row);
    };
    window.addEventListener('lintas:open-driver-chat', onOpen);
    return () => window.removeEventListener('lintas:open-driver-chat', onOpen);
    // openConvo is stable enough (closes over stable setters + the bind helper); listRef keeps list fresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const kindLabel = (k: string) => (k === 'system' ? 'Lintas' : k === 'fleet_group' ? 'Group' : k === 'carrier_driver' ? 'Driver' : 'Customer');
  const q = query.trim().toLowerCase();
  const filtered = q ? list.filter((e) => e.otherName.toLowerCase().includes(q) || e.lane.toLowerCase().includes(q)) : list;

  const activeKey = open ? open.entry.kind + open.entry.key : null;
  const ob = open ? bind(open.entry) : null;
  const title = open
    ? (open.entry.kind === 'system'
      ? 'Lintas · Official account'
      : open.entry.kind === 'fleet_group'
        ? 'Fleet group · All drivers'
        : `${kindLabel(open.entry.kind)}: ${open.entry.otherName}${open.entry.lane ? ` · ${open.entry.lane}` : ''}`)
    : '';

  // Side-by-side 2-pane (≥860px): the rail (list) + the conversation coexist. Mobile (<860px) is a
  // single column — opening a row adds `has-convo`, which hides the rail and shows the convo.
  return (
    <div className={`chatapp${open ? ' has-convo' : ''}`}>
      <aside className="chatrail">
        <div className="chatsearch">
          <span className="ic" aria-hidden="true">🔍</span>
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search driver or customer name..." />
          {query && <button type="button" className="clear" aria-label="Clear search" onClick={() => setQuery('')}>✕</button>}
        </div>
        {err && <div className="hint" style={{ margin: '0 0 10px' }}>{err}</div>}
        <div className="chatlist-scroll">
          {filtered.length === 0 ? (
            <p className="note" style={{ padding: '16px 6px' }}>{list.length === 0 ? 'No conversations yet. Chat appears when there is an active order.' : 'No matches.'}</p>
          ) : (
            <div className="chatlist">
              {filtered.map((e) => {
                const fromMe = e.lastSenderRole === 'carrier';
                return (
                  <button key={e.kind + e.key} className={`crow${activeKey === e.kind + e.key ? ' on' : ''}`} onClick={() => openConvo(e)} disabled={pending}>
                    <span className={`av ${e.kind}`} aria-hidden>{e.kind === 'system' ? 'L' : e.kind === 'fleet_group' ? '👥' : initials(e.otherName)}</span>
                    <span className="cmeta">
                      <span className="l1">
                        <span className="cn">{e.otherName}</span>
                        {e.verified && <VerifIcon />}
                        {(e.kind === 'system' || e.kind === 'fleet_group') && <span className="pin" aria-hidden>📌</span>}
                      </span>
                      <span className="cp">
                        {/* A customer thread is PER-ORDER + a driver may be on a job, so the lane gives
                            context that tells same-name rows apart (ISSUE-004). */}
                        {(e.kind === 'carrier_customer' || e.kind === 'carrier_driver') && e.lane && <span className="me">{e.lane} · </span>}
                        {e.lastMessage
                          ? <>{fromMe && <span className="me">You: </span>}{e.lastMessage}</>
                          : (e.kind === 'system' ? 'Official Lintas account' : e.kind === 'fleet_group' ? 'All drivers + dispatcher' : 'no messages yet')}
                      </span>
                    </span>
                    <span className="cright">
                      <span className="ct">{fmtTime(e.lastAt)}</span>
                      {e.unread > 0 && <span className="badge">{e.unread}</span>}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </aside>
      <section className="chatconvo">
        {open && ob ? (
          <>
            <button className="btn ghost sm cvback" onClick={() => setOpen(null)}>← All messages</button>
            <ChatThread key={activeKey} initial={open.view} myRole="carrier" send={ob.send} reload={ob.load} title={title} call={callBind(open.entry)} uploadImage={uploadChatImage} variant="fill" />
          </>
        ) : (
          <div className="convo-empty">Choose a conversation to open messages.</div>
        )}
      </section>
    </div>
  );
}
