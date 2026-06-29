'use client';

import { IncomingCallBanner } from './IncomingCallBanner';
import {
  carrierPollIncoming, carrierCallDriverAnswer, carrierCallDriverEnd,
  carrierCallCustomerAnswer, carrierCallCustomerEnd,
} from '@/app/calling/actions';

/**
 * The dispatcher's incoming-call ring (V4) — mounted once on the dashboard. Polls across ALL the
 * carrier's conversations and routes Jawab/Decline to the right action by the incoming call's thread
 * kind (a driver calling on a shipment vs a customer calling on an order). NAME-only.
 */
export function CarrierCallWatcher() {
  return (
    <IncomingCallBanner
      poll={carrierPollIncoming}
      answer={(inc) => (inc.threadKind === 'driver_standing'
        ? carrierCallDriverAnswer(inc.key, inc.callId)
        : carrierCallCustomerAnswer(inc.key, inc.callId))}
      end={(inc, o) => (inc.threadKind === 'driver_standing'
        ? carrierCallDriverEnd(inc.key, inc.callId, o)
        : carrierCallCustomerEnd(inc.key, inc.callId, o))}
      title={(inc) => inc.fromName}
    />
  );
}
