'use client';

import { useState, useTransition } from 'react';
import { ChatThread, type ThreadView, type ChatCall, type ChatImageUpload } from './ChatThread';
import type { SenderRole } from '@/lib/messaging';

/**
 * Opens an in-app thread on demand (M10) — the thread view is fetched only when the user taps,
 * so a page with many jobs doesn't pre-load every conversation. `load`/`send` are bound server
 * actions supplied per surface.
 */
export function LazyChat({
  myRole, label, load, send, call, uploadImage,
}: {
  myRole: SenderRole;
  label: string;
  load: () => Promise<ThreadView | null>;
  send: (body: string, imageRef?: string | null) => Promise<{ ok: boolean; error?: string }>;
  call?: ChatCall;
  uploadImage?: ChatImageUpload;
}) {
  const [view, setView] = useState<ThreadView | null>(null);
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [err, setErr] = useState('');

  function onOpen() {
    start(async () => {
      const v = await load();
      if (!v) { setErr('Conversation is not available yet.'); return; }
      setView(v); setOpen(true); setErr('');
    });
  }

  if (open && view) return <ChatThread initial={view} myRole={myRole} send={send} reload={load} title={label} call={call} uploadImage={uploadImage} />;
  return (
    <div>
      <button className="btn ghost sm" disabled={pending} onClick={onOpen}>{pending ? 'Membuka…' : label}</button>
      {err && <span className="note" style={{ marginLeft: 8 }}>{err}</span>}
    </div>
  );
}
