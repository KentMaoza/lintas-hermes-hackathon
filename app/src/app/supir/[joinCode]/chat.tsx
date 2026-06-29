'use client';

import { useState, useTransition } from 'react';
import { ChatThread, type ThreadView } from '@/components/ChatThread';
import { driverChatReload, driverChatSend, driverGroupReload, driverGroupChatSend, driverUploadChatImage } from '@/app/messaging/actions';
import { driverCallStart, driverCallEnd, driverCallHistoryAction } from '@/app/calling/actions';

/**
 * The driver's "Pesan" tab (supir-chat Wave 2): a WhatsApp-style 2-row list — the STANDING ekspedisi
 * thread (D-SUPIR-2, with the 📞 voice binding) + the Group armada (D-SUPIR-3, no call: D5 voice is
 * 1:1). Tapping a row opens a full-height ChatThread (variant='fill') with the mobile back pattern.
 * Reuses the dashboard chat-center CSS (.chatapp/.crow/.av). Name-only, in-app only (1.11).
 */

type Row = 'standing' | 'group';

const initials = (name: string) =>
  name.trim().split(/\s+/).filter((w) => !/^(cv|pt|ud|tbk)\.?$/i.test(w)).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('')
  || name.trim()[0]?.toUpperCase() || '?';

const VerifIcon = () => (
  <svg className="verif" width="15" height="15" viewBox="0 0 24 24" fill="currentColor" stroke="none" role="img" aria-label="verified">
    <path d="M12 2l2.4 1.8 3-.2 1 2.8 2.5 1.6-.9 2.9.9 2.9-2.5 1.6-1 2.8-3-.2L12 22l-2.4-1.8-3 .2-1-2.8L3.1 16l.9-2.9-.9-2.9 2.5-1.6 1-2.8 3 .2z" />
    <path d="M9 12l2 2 4-4" stroke="#fff" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export function DriverChat({ joinCode, carrierName, unread, onOpenStanding, onOpenGroup }: {
  joinCode: string;
  carrierName: string;
  unread: { standing: number; group: number };
  onOpenStanding: () => void;
  onOpenGroup: () => void;
}) {
  const [open, setOpen] = useState<Row | null>(null);
  const [view, setView] = useState<ThreadView | null>(null);
  const [pending, start] = useTransition();
  const [err, setErr] = useState('');

  function openRow(row: Row) {
    start(async () => {
      const v = await (row === 'standing' ? driverChatReload(joinCode) : driverGroupReload(joinCode));
      if (!v) { setErr('Conversation is not available yet.'); return; }
      setErr(''); setView(v); setOpen(row);
      (row === 'standing' ? onOpenStanding : onOpenGroup)(); // optimistic badge clear (the open marked it read)
    });
  }

  // The standing thread gets the 1:1 voice binding; the group gets none (D5 voice is 1:1).
  const bind = open === 'standing'
    ? {
        load: () => driverChatReload(joinCode),
        send: (b: string, img?: string | null) => driverChatSend(joinCode, b, img),
        call: { title: carrierName, start: () => driverCallStart(joinCode), end: (id: string, o: 'ended' | 'missed' | 'declined' | 'failed') => driverCallEnd(joinCode, id, o), history: () => driverCallHistoryAction(joinCode) },
      }
    : { load: () => driverGroupReload(joinCode), send: (b: string, img?: string | null) => driverGroupChatSend(joinCode, b, img), call: undefined };
  const title = open === 'standing' ? carrierName : 'Fleet group';

  return (
    <div className={`chatapp${open ? ' has-convo' : ''}`}>
      <aside className="chatrail">
        {err && <div className="hint" style={{ margin: '10px 0' }}>{err}</div>}
        <div className="chatlist-scroll">
          <div className="chatlist">
            <button className={`crow${open === 'standing' ? ' on' : ''}`} onClick={() => openRow('standing')} disabled={pending}>
              <span className="av driver_standing" aria-hidden>{initials(carrierName)}</span>
              <span className="cmeta">
                <span className="l1"><span className="cn">{carrierName}</span><VerifIcon /></span>
                <span className="cp">Carrier</span>
              </span>
              <span className="cright">{unread.standing > 0 && <span className="badge">{unread.standing}</span>}</span>
            </button>
            <button className={`crow${open === 'group' ? ' on' : ''}`} onClick={() => openRow('group')} disabled={pending}>
              <span className="av fleet_group" aria-hidden>👥</span>
              <span className="cmeta">
                <span className="l1"><span className="cn">Fleet group</span></span>
                <span className="cp">All drivers + dispatcher</span>
              </span>
              <span className="cright">{unread.group > 0 && <span className="badge">{unread.group}</span>}</span>
            </button>
          </div>
        </div>
      </aside>
      <section className="chatconvo">
        {open && view ? (
          <>
            <button className="btn ghost sm cvback" onClick={() => setOpen(null)}>← All messages</button>
            <ChatThread key={open} initial={view} myRole="driver" send={bind.send} reload={bind.load} title={title} call={bind.call} uploadImage={(ct) => driverUploadChatImage(joinCode, ct)} variant="fill" />
          </>
        ) : (
          <div className="convo-empty">Choose a conversation to open messages.</div>
        )}
      </section>
    </div>
  );
}
