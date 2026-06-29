import type { GpsVendor, GpsPing } from './types';
import { recordCost } from './cost-meter';
import { logger } from '@/lib/log';

const glog = logger('gps');

/**
 * Stub GPS ingest wrapper (M0). Real ingest is hourly + offline-buffered and
 * self-hosted (~Rp 0 marginal — the driver bears the data). Here it just logs.
 */
class StubGps implements GpsVendor {
  async ingestPing(ping: GpsPing): Promise<void> {
    // Don't log raw coordinates (location is personal data, PDP) — just whether it's a dead-zone.
    glog.debug({ shipmentId: ping.shipmentId, deadZone: ping.lat === null }, 'stub gps ping');
    recordCost({ vendor: 'gps', op: 'ingestPing', costRupiah: 0, ref: ping.shipmentId });
  }
}

export const gps: GpsVendor = new StubGps();
