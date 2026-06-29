import { redirect } from 'next/navigation';
import { getSession } from '@/lib/session';
import { getMyCarrier } from '@/lib/carrier-repo';
import { listPendingOffersForCarrier, listAssignableDrivers } from '@/lib/offer-repo';
import { listActiveJobsForCarrier } from '@/lib/dispatch-repo';
import { latestMilestoneByShipment } from '@/lib/tracking-repo';
import { anomaliesForJobs } from '@/lib/checkin-repo';
import { listPayoutsForCarrier } from '@/lib/settlement-repo';
import { getCarrierReputation } from '@/lib/reputation-repo';
import { getRateCard } from '@/lib/rate-card-repo';
import { listCarrierThreads } from '@/lib/messaging-repo';
import { DispatcherInbox } from './inbox';
import { DispatchJobs } from './jobs';
import { CarrierPayouts } from './payouts';
import { CarrierReputation } from './reputation';
import { FleetReadiness } from './fleet';
import { FleetRoster } from './roster';
import { HargaPanel } from './harga';
import { ChatCenter } from './chat-center';
import { DashboardShell } from './shell';
import { BoardTabs } from './board-tabs';
import { CarrierCallWatcher } from '@/components/CarrierCallWatcher';
import { AppHeader } from '@/components/AppHeader';
import { WhoBlock } from '@/components/WhoBlock';

export const dynamic = 'force-dynamic';

/** Dispatcher inbox — the acceptance hinge surface (the thing DECISIONS 2.1 said was missing). */
export default async function DashboardPage() {
  const session = await getSession();
  if (!session) redirect('/masuk?next=/dashboard');

  const carrier = await getMyCarrier(session.accountId);
  if (!carrier) {
    return (
      <>
        <AppHeader sub="Carrier dashboard" action={<WhoBlock role="carrier" />} />
        <div className="wrap" style={{ maxWidth: 560 }}>
          <div className="card" style={{ marginTop: 40 }}>
            <h2 className="title">No fleet yet</h2>
            <p className="lede">This account is not registered as a carrier yet. Register first to receive orders.</p>
            <a className="btn" href="/gabung">Join as carrier →</a>
          </div>
        </div>
      </>
    );
  }

  const [offers, drivers, jobs, payouts, reputation, rateCard, chatList] = await Promise.all([
    listPendingOffersForCarrier(carrier.id),
    listAssignableDrivers(carrier.id),
    listActiveJobsForCarrier(carrier.id),
    listPayoutsForCarrier(carrier.id),
    getCarrierReputation(carrier.id),
    getRateCard(carrier.id),
    listCarrierThreads(carrier.id),
  ]);
  const shipmentIds = jobs.map((j) => j.shipmentId);
  // Both reads are now one windowed query each (Wave 3): the latest milestone per shipment,
  // and the check-in agent's "perlu dicek" flags assessed straight off the jobs we already
  // loaded (anomaliesForJobs re-fetches neither shipments nor orders).
  const [lastByShp, anomalyByShp] = await Promise.all([
    latestMilestoneByShipment(shipmentIds),
    anomaliesForJobs(jobs),
  ]);
  const inbox = JSON.parse(JSON.stringify({ offers, drivers, companyName: carrier.companyName, verified: carrier.status === 'verified' }));
  const jobsData = JSON.parse(JSON.stringify(jobs.map((j) => {
    const a = anomalyByShp.get(j.shipmentId);
    // Allowlist the client fields explicitly: the server-only timing fields the assessor used
    // (carrierId/orderId/assignedAt/loadedAt/shipDate/etaMaxDays) can never leak into the
    // board payload, even if more are added to ActiveJob later.
    return {
      shipmentId: j.shipmentId, orderId: j.orderId, state: j.state, driverId: j.driverId, driverName: j.driverName,
      driverJoinCode: j.driverJoinCode, driverPhone: j.driverPhone, truckType: j.truckType, truckPlate: j.truckPlate,
      originKota: j.originKota, destKota: j.destKota, cargoDesc: j.cargoDesc, weightTon: j.weightTon,
      last: lastByShp.get(j.shipmentId) ?? null,
      anomaly: a ? { reason: a.reason, message: a.message } : null,
    };
  })));
  const baseUrl = process.env.APP_BASE_URL ?? '';
  // Readiness payload built from the already-loaded carrier.trucks (withFleet excludes
  // soft-deleted, Phase 0) — no redundant query. Explicit allowlist: only readiness fields.
  const fleetData = carrier.trucks.map((t) => ({
    id: t.id, type: t.type, typeCustomName: t.typeCustomName, plate: t.plate,
    state: t.state, verificationStatus: t.verificationStatus,
    unavailableUntil: t.unavailableUntil ? t.unavailableUntil.toISOString() : null,
    unavailableReason: t.unavailableReason,
  }));
  // Roster payload (Phase F) — full fleet-composition fields, explicit allowlist; built from
  // the already-loaded carrier.trucks/drivers (deletedAt-filtered, Phase 0) — no extra query.
  const verified = carrier.status === 'verified';
  const rosterTrucks = carrier.trucks.map((t) => ({
    id: t.id, type: t.type, typeCustomName: t.typeCustomName, plate: t.plate, maxTon: t.maxTon,
    bakP: t.bakP, bakL: t.bakL, bakT: t.bakT, kondisi: t.kondisi, catatan: t.catatan,
    stnkValidUntil: t.stnkValidUntil ? t.stnkValidUntil.toISOString() : null,
    stnkPhotoRef: t.stnkPhotoRef,
    nomorRangka: t.nomorRangka, enginePhotoRef: t.enginePhotoRef, kirNo: t.kirNo,
    kirValidUntil: t.kirValidUntil ? t.kirValidUntil.toISOString() : null,
    frontPhotoRef: t.frontPhotoRef, leftPhotoRef: t.leftPhotoRef, rightPhotoRef: t.rightPhotoRef, rearPhotoRef: t.rearPhotoRef,
    state: t.state, verificationStatus: t.verificationStatus,
  }));
  const rosterDrivers = carrier.drivers.map((d) => ({
    id: d.id, name: d.name, phone: d.phone, ktpNo: d.ktpNo,
    ktpPhotoRef: d.ktpPhotoRef,
    simType: d.simType,
    simValidUntil: d.simValidUntil ? d.simValidUntil.toISOString() : null,
    simPhotoRef: d.simPhotoRef,
    penanggungJawabName: d.penanggungJawabName, defaultTruckId: d.defaultTruckId,
    joinCode: d.joinCode, verificationStatus: d.verificationStatus,
  }));
  // Rate-card payload (Phase P1) — explicit allowlist (drops id/rawSource/confidence).
  const rateCardItems = rateCard.items.map((i) => ({ cls: i.cls, routeKey: i.routeKey, amountIDR: i.amountIDR, basis: i.basis, opsFlagged: i.opsFlagged }));
  const chatUnread = chatList.reduce((n, c) => n + c.unread, 0);
  return (
    <>
      <CarrierCallWatcher />
      <DashboardShell
        header={<AppHeader sub="Carrier dashboard" action={<WhoBlock role="carrier" />} />}
        chat={<ChatCenter initial={chatList} />}
        chatUnread={chatUnread}
      >
        {/* Two intent groups: "Needs you" (the money-critical hinge + active work) leads; fleet/
            pricing/reputation admin moves behind "Fleet & pricing". */}
        <BoardTabs
          perluCount={offers.length}
          perlu={<>
            <DispatcherInbox {...inbox} />
            <DispatchJobs jobs={jobsData} baseUrl={baseUrl} />
            <CarrierPayouts payouts={payouts} />
          </>}
          kelola={<>
            <FleetReadiness fleet={fleetData} verified={verified} />
            <FleetRoster trucks={rosterTrucks} drivers={rosterDrivers} baseUrl={baseUrl} verified={verified} />
            <HargaPanel items={rateCardItems} verified={verified} trucks={rosterTrucks} />
            <CarrierReputation reputation={reputation} />
          </>}
        />
      </DashboardShell>
    </>
  );
}
