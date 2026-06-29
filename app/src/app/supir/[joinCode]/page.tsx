import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { AppHeader } from '@/components/AppHeader';
import { getDriverJobView } from '@/lib/dispatch-repo';
import { clientIp } from '@/lib/join-throttle';
import { waMeLink } from '@/lib/dispatch';
import { SwitchCode } from './SwitchCode';
import { DriverShell } from './shell';

// No-login, per-driver view — always rendered from live server state.
export const dynamic = 'force-dynamic';

// Reached only by a private dispatcher-issued join code (never linked or sitemapped) — keep it
// out of search indexes so a leaked code can't surface a driver's live job in results.
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

/**
 * M5 driver view: a no-login job view reached by a dispatcher-issued join code.
 * The driver confirms loading (weighbridge-in) and delivery (POD) and can report
 * exceptions — each action is the field event that drives the lifecycle and (on
 * POD) frees the truck. Static shell here; the interactive cards are `DriverJobs`.
 */
export default async function DriverJobPage({ params }: { params: Promise<{ joinCode: string }> }) {
  const { joinCode } = await params;
  // Request-scoped: pass the client IP so the URL path is throttled too (P3 — not just the entry action).
  const view = await getDriverJobView(joinCode, { ip: clientIp(await headers()) });
  const dispatcherWa = view?.carrierPhone ? waMeLink(view.carrierPhone, 'Hi, I am a Lintas driver.') : null;

  return (
    <>
      <AppHeader sub="Driver tasks" />

      {!view ? (
        <div className="wrap" style={{ maxWidth: 560 }}>
          <div className="card" style={{ marginTop: 32 }}>
            <div className="eyebrow">Invalid code</div>
            <h2 className="title" style={{ fontSize: 24 }}>This link is inactive</h2>
            <p className="lede">
              The join code is wrong or has been replaced. Ask your dispatcher or carrier office for a new link.
            </p>
            <SwitchCode label="Enter another code" />
          </div>
        </div>
      ) : (
        <DriverShell
          joinCode={joinCode}
          carrierName={view.carrierName}
          driverName={view.driverName}
          jobs={JSON.parse(JSON.stringify(view.jobs))}
          dispatcherWa={dispatcherWa}
        />
      )}
    </>
  );
}
