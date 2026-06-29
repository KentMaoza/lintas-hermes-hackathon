import { redirect } from 'next/navigation';
import { getSession } from '@/lib/session';
import { isAdminPhone } from '@/lib/auth';
import { prisma } from '@/lib/db';
import { listPayablePayoutsForOps } from '@/lib/settlement-repo';
import { getPilotMetrics } from '@/lib/metrics-repo';
import { AdminReview } from './review';
import { PayoutOps } from './payouts';
import { PilotMetricsPanel } from './metrics';
import { AppHeader } from '@/components/AppHeader';
import { LogoutButton } from '@/app/logout/LogoutButton';

export const dynamic = 'force-dynamic';

/** Lintas verification gate. Admin-only (env phone allowlist). */
export default async function AdminPage() {
  const session = await getSession();
  if (!session) redirect('/masuk?next=/admin');
  if (!isAdminPhone(session.phone)) {
    return (
      <>
        <AppHeader sub="Fleet verification" action={<LogoutButton />} />
        <div className="wrap" style={{ maxWidth: 560 }}>
          <div className="card" style={{ marginTop: 40 }}>
            <h2 className="title">Access denied</h2>
            <p className="lede">This page is only for Lintas admins.</p>
          </div>
        </div>
      </>
    );
  }

  // Exclude soft-deleted rows (Phase 0) so the review queue matches the gate (which also
  // filters `deletedAt: null` in confirmCarrier) — no ghost trucks/drivers shown.
  const fleetOf = async (carrierId: string) => ({
    trucks: await prisma.truck.findMany({ where: { carrierId, deletedAt: null }, orderBy: { createdAt: 'asc' } }),
    drivers: await prisma.driver.findMany({ where: { carrierId, deletedAt: null }, orderBy: { createdAt: 'asc' } }),
  });

  // Queue 1 — submitted carriers awaiting the first verification gate.
  const submitted = await prisma.carrier.findMany({ where: { status: 'submitted' }, orderBy: { submittedAt: 'asc' } });
  const submittedData = await Promise.all(submitted.map(async (c) => ({ carrier: c, ...(await fleetOf(c.id)) })));

  // Queue 2 — "Perubahan armada" (Phase F): VERIFIED carriers with ≥1 pending truck/driver (a
  // self-added/edited item awaiting per-item re-approval). Scan the small pending-item set, then
  // load only the affected verified carriers' fleets — never pull every verified carrier's fleet.
  const [pendingTrucks, pendingDrivers] = await Promise.all([
    prisma.truck.findMany({ where: { verificationStatus: 'pending', deletedAt: null }, select: { carrierId: true } }),
    prisma.driver.findMany({ where: { verificationStatus: 'pending', deletedAt: null }, select: { carrierId: true } }),
  ]);
  const candidateIds = [...new Set([...pendingTrucks, ...pendingDrivers].map((x) => x.carrierId))];
  const changeCarriers = candidateIds.length
    ? await prisma.carrier.findMany({ where: { id: { in: candidateIds }, status: 'verified' }, orderBy: { companyName: 'asc' } })
    : [];
  const changeData = await Promise.all(changeCarriers.map(async (c) => ({ carrier: c, ...(await fleetOf(c.id)) })));

  const data = JSON.parse(JSON.stringify(submittedData));
  const changes = JSON.parse(JSON.stringify(changeData));
  const payouts = await listPayablePayoutsForOps();
  const metrics = await getPilotMetrics();
  return (
    <>
      <AdminReview queue={data} changeQueue={changes} />
      <PilotMetricsPanel data={metrics} />
      <PayoutOps payouts={payouts} />
    </>
  );
}
