/**
 * Prisma error helpers shared across repos.
 *
 * P2002 = unique-constraint violation. For a soft-lock partial unique index
 * (`offer_active_truck_unique`, `shipment_active_driver_unique`), a P2002 on
 * insert/update means another order/shipment just claimed that truck/driver — the
 * caller turns it into "just got taken".
 */
function prismaCode(e: unknown): string | undefined {
  return typeof e === 'object' && e !== null && 'code' in e ? (e as { code?: string }).code : undefined;
}

export function isUniqueViolation(e: unknown): boolean {
  return prismaCode(e) === 'P2002';
}

/** Which unique constraint a P2002 hit (so we can tell truck vs driver apart). */
export function uniqueViolationTarget(e: unknown): string {
  if (!isUniqueViolation(e)) return '';
  const meta = (e as { meta?: { target?: unknown } }).meta;
  const target = meta?.target;
  return Array.isArray(target) ? target.join(',') : typeof target === 'string' ? target : '';
}

/**
 * Transient transaction errors worth treating as "contention, try again / truck
 * taken" rather than a 500: P2028 = interactive-transaction timeout, P2034 =
 * write conflict / deadlock (the soft-lock INSERT blocking on a concurrent
 * uncommitted INSERT for the same row can surface as either under load).
 */
export function isRetryableTxError(e: unknown): boolean {
  const c = prismaCode(e);
  return c === 'P2028' || c === 'P2034';
}
