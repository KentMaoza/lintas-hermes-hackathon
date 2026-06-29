import type { Metadata } from 'next';
import { AppHeader } from '@/components/AppHeader';
import { JoinCodeEntry } from './entry';

// The code-entry screen — always live; never indexed (it leads to a no-login driver view).
export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

/**
 * Driver code-entry (P3 / D-DRIVER-1, the PULL reach). A driver opens the installed app (Play TWA in
 * P4) and types the dispatcher-issued join code to reach their job view at /supir/<code>. This is the
 * app-code prerequisite for the Play TWA (launchUrl=/supir) and any automated GPS ingest.
 */
export default function DriverEntryPage() {
  return (
    <>
      <AppHeader sub="Driver tasks" />
      <div className="wrap" style={{ maxWidth: 460 }}>
        <JoinCodeEntry />
      </div>
    </>
  );
}
