import { redirect, notFound } from 'next/navigation';
import { getSession } from '@/lib/session';
import { getMyOrderStatus } from '@/lib/customer-repo';
import { OrderStatus } from './status';

export const dynamic = 'force-dynamic';

/** Customer order-status / waiting view — renders live server state for one order. */
export default async function OrderStatusPage({ params }: { params: Promise<{ orderId: string }> }) {
  const { orderId } = await params;
  const session = await getSession();
  if (!session) redirect(`/masuk?next=/kirim/${orderId}`);

  const status = await getMyOrderStatus(session.accountId, orderId);
  if (!status) notFound();
  return <OrderStatus initial={JSON.parse(JSON.stringify(status))} />;
}
