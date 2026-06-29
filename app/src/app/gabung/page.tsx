import { redirect } from 'next/navigation';
import { getSession } from '@/lib/session';
import { getOrCreateDraftCarrier } from '@/lib/carrier-repo';
import { getRateCard } from '@/lib/rate-card-repo';
import { OnboardingFlow } from './flow';

export const dynamic = 'force-dynamic';

/** Auth-gated carrier onboarding. Loads (or creates) the account's draft carrier + its rate card
 *  (so the P2 "Harga" step pre-fills and a re-save can't clobber prior rows). */
export default async function GabungPage() {
  const session = await getSession();
  if (!session) redirect('/masuk?next=/gabung');

  const carrier = await getOrCreateDraftCarrier(session.accountId);
  const rateCard = await getRateCard(carrier.id);
  // Serialize for the client (Dates → ISO; this record has no BigInt fields). Rate items are
  // already plain (amountIDR is a number, no BigInt/Date), so they pass straight through.
  const initial = JSON.parse(JSON.stringify(carrier));
  const rateItems = rateCard.items.map((i) => ({ cls: i.cls, routeKey: i.routeKey, amountIDR: i.amountIDR, basis: i.basis, opsFlagged: i.opsFlagged }));
  return <OnboardingFlow initial={initial} rateItems={rateItems} />;
}
