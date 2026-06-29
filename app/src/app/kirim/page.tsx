import { redirect } from 'next/navigation';
import { getSession } from '@/lib/session';
import { KirimFlow } from './flow';

export const dynamic = 'force-dynamic';

/** Auth-gated customer request + sourcing flow. */
export default async function KirimPage() {
  const session = await getSession();
  if (!session) redirect('/masuk?next=/kirim');
  return <KirimFlow />;
}
