'use client';

import { useState, useRef, useEffect } from 'react';
import { IncomingCallBanner } from '@/components/IncomingCallBanner';
import { driverPoll, driverCallAnswer, driverCallEnd } from '@/app/calling/actions';
import { DriverJobs, type Job } from './job';
import { DriverChat } from './chat';
import { SwitchCode } from './SwitchCode';

/**
 * The driver shell (supir-chat Wave 2 / D-SUPIR-1): a `Tugas | Pesan` two-tab view on
 * `/supir/[joinCode]`. **Tugas is the default** — POD/tracking are the lifecycle spine; Pesan pulls
 * attention via its unread badge. Both panels stay MOUNTED (toggled by display) so their state
 * survives a tab switch. The incoming-call ring + the unread poll ride ONE 4s payload (`driverPoll`)
 * mounted once here — no new cron, no push (1.11). Voice lives on the standing thread inside Pesan.
 */
export function DriverShell({ joinCode, carrierName, driverName, jobs, dispatcherWa }: {
  joinCode: string;
  carrierName: string;
  driverName: string | null;
  jobs: Job[];
  dispatcherWa: string | null;
}) {
  const [tab, setTab] = useState<'tugas' | 'pesan'>('tugas');
  const [unread, setUnread] = useState({ standing: 0, group: 0 });
  const total = unread.standing + unread.group;
  // Guard the badge setState symmetrically with the banner's own unmount guard: the poll runs inside
  // the banner's interval, but setUnread lives here, so a poll resolving after unmount would dispatch
  // outside the banner's `alive` check (a no-op on React 19, but kept clean).
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);

  return (
    <>
      {/* One combined poll feeds BOTH the incoming-call banner and the Pesan unread badge. */}
      <IncomingCallBanner
        poll={async () => {
          const s = await driverPoll(joinCode);
          if (mounted.current) setUnread({ standing: s.unreadStanding, group: s.unreadGroup });
          return s.incoming;
        }}
        answer={(inc) => driverCallAnswer(joinCode, inc.callId)}
        end={(inc, o) => driverCallEnd(joinCode, inc.callId, o)}
        title={(inc) => inc.fromName}
      />

      <div className="dtabs" role="tablist" aria-label="Driver view">
        <button role="tab" aria-selected={tab === 'tugas'} className={`dtab${tab === 'tugas' ? ' on' : ''}`} onClick={() => setTab('tugas')}>Tasks</button>
        <button role="tab" aria-selected={tab === 'pesan'} className={`dtab${tab === 'pesan' ? ' on' : ''}`} onClick={() => setTab('pesan')}>
          Messages{total > 0 && <span className="cnt">{total}</span>}
        </button>
      </div>

      <div role="tabpanel" hidden={tab !== 'tugas'} style={{ display: tab === 'tugas' ? 'block' : 'none' }}>
        <div className="wrap" style={{ maxWidth: 560 }}>
          <div style={{ padding: '20px 0 4px' }}>
            <div className="eyebrow">{carrierName}</div>
            <h2 className="title">{driverName ? `Hi, ${driverName}` : 'Your tasks'}</h2>
            <p className="lede">{jobs.length === 0 ? 'No active tasks yet.' : `${jobs.length} active tasks.`}</p>
          </div>
          <DriverJobs joinCode={joinCode} jobs={jobs} onOpenChat={() => setTab('pesan')} />
          {dispatcherWa && (
            <div className="card">
              <p className="note" style={{ marginBottom: 10 }}>Need help or instructions? Contact the dispatcher.</p>
              <a className="btn block" href={dispatcherWa} target="_blank" rel="noreferrer">Contact dispatcher (WhatsApp)</a>
            </div>
          )}
          <div style={{ margin: '8px 0 32px' }}><SwitchCode /></div>
        </div>
      </div>

      <div role="tabpanel" hidden={tab !== 'pesan'} style={{ display: tab === 'pesan' ? 'block' : 'none' }}>
        <DriverChat
          joinCode={joinCode}
          carrierName={carrierName}
          unread={unread}
          onOpenStanding={() => setUnread((u) => ({ ...u, standing: 0 }))}
          onOpenGroup={() => setUnread((u) => ({ ...u, group: 0 }))}
        />
      </div>
    </>
  );
}
