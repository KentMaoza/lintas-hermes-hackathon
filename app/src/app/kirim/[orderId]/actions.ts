'use server';

import { getSession } from '@/lib/session';
import { getMyOrderStatus, customerOwnsOrder, type OrderStatusView } from '@/lib/customer-repo';
import { ensureInvoiceForOrder, createCollectCharge } from '@/lib/settlement-repo';
import { cancelByCustomer } from '@/lib/offer-repo';

/** Re-read the live order status (polled by the client waiting view). Auth-scoped. */
export async function refreshOrderStatus(orderId: string): Promise<OrderStatusView | null> {
  const session = await getSession();
  if (!session) return null;
  return getMyOrderStatus(session.accountId, orderId);
}

/**
 * Customer cancels while still waiting on acceptance: the pending offer is superseded,
 * ALL held trucks are freed, the order flips to cancelled (M9 hinge `cancelByCustomer`,
 * auth-scoped inside the repo). `cancelled: false` means nothing was cancellable —
 * an accept won the race — so the caller re-polls instead of claiming success.
 */
export async function cancelOrder(orderId: string): Promise<{ ok: boolean; cancelled: boolean }> {
  const session = await getSession();
  if (!session) return { ok: false, cancelled: false };
  const r = await cancelByCustomer(orderId, session.accountId);
  if (!r.ok) return { ok: false, cancelled: false };
  return { ok: true, cancelled: r.cancelled };
}

/**
 * Start payment for a delivered order (M6): ensure the invoice exists, create a
 * Stripe payment charge, return the payment reference. Auth-scoped to the order's customer.
 * `customer_paid` is NOT set here — that happens only via the verified webhook (#3).
 */
export async function startPayment(orderId: string): Promise<{ ok: true; paymentRef: string | null } | { ok: false; error: string }> {
  const session = await getSession();
  if (!session) return { ok: false, error: 'unauthenticated' };
  if (!(await customerOwnsOrder(session.accountId, orderId))) return { ok: false, error: 'forbidden' };
  const inv = await ensureInvoiceForOrder(orderId);
  if (!inv.ok) return { ok: false, error: inv.error };
  const charge = await createCollectCharge(inv.invoiceId);
  if (!charge.ok) return { ok: false, error: charge.error };
  return { ok: true, paymentRef: charge.data.paymentRef };
}
