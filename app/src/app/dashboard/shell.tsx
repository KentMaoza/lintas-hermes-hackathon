'use client';

import { useState, useEffect, type ReactNode } from 'react';

/**
 * The two-tab dashboard shell (BUILD-PLAN-CHAT-WHATSAPP.md, Slice 4): Pesan | Dashboard. "Pesan"
 * (the WhatsApp-style chat) is the DEFAULT surface — mobile-first, low-literacy. Both panels stay
 * MOUNTED and are toggled by CSS `display`, so the dashboard sections keep their client state (the
 * inbox countdown, fleet toggles, …) across tab switches. The app header is rendered ONCE here.
 */
export function DashboardShell({ header, chat, chatUnread, children }: {
  header: ReactNode;
  chat: ReactNode;
  chatUnread: number;
  children: ReactNode;
}) {
  const [tab, setTab] = useState<'chat' | 'dashboard'>('chat');
  // A job card on the Dashboard tab can request opening a driver chat (Wave 3): switch to Pesan so
  // the chat-center (which also listens for the same event) can open that driver's standing thread.
  useEffect(() => {
    const toChat = () => setTab('chat');
    window.addEventListener('lintas:open-driver-chat', toChat);
    return () => window.removeEventListener('lintas:open-driver-chat', toChat);
  }, []);
  return (
    <>
      {header}
      <div className="dtabs" role="tablist" aria-label="Dashboard view">
        <button role="tab" aria-selected={tab === 'chat'} className={`dtab${tab === 'chat' ? ' on' : ''}`} onClick={() => setTab('chat')}>
          Messages{chatUnread > 0 && <span className="cnt">{chatUnread}</span>}
        </button>
        <button role="tab" aria-selected={tab === 'dashboard'} className={`dtab${tab === 'dashboard' ? ' on' : ''}`} onClick={() => setTab('dashboard')}>
          Dashboard
        </button>
      </div>
      <div role="tabpanel" hidden={tab !== 'chat'} style={{ display: tab === 'chat' ? 'block' : 'none' }}>{chat}</div>
      <div role="tabpanel" hidden={tab !== 'dashboard'} style={{ display: tab === 'dashboard' ? 'block' : 'none' }}>{children}</div>
    </>
  );
}
