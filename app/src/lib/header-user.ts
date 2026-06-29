import { prisma } from '@/lib/db';
import { getSession } from '@/lib/session';
import { logger } from '@/lib/log';

const log = logger('header-user');

/** The logged-in account's display identity (name + company) + which app "home" they own,
 *  for the header. Null = not logged in. */
export interface HeaderUser {
  name: string | null;
  company: string | null;
  /** Derived from a linked Carrier/Customer (NOT account.role, which the normal flow never
   *  sets): so the public header can offer a way back into the app (carrier → /dashboard,
   *  customer → /kirim). `null` for an account that has neither yet. */
  home: 'carrier' | 'customer' | null;
}

/**
 * Resolve the header identity from the session. Shared by `/api/me` (the in-app WhoBlock
 * fetches it) and the public pages (which read it server-side and pass it to SiteHeader, so
 * the logged-in/out header renders correct on first paint — no flash). Reads only the two
 * display fields, never the phone (PDP). The `home` is derived from a linked Carrier/Customer
 * (both `accountId @unique`) so a logged-in expedition/customer on the landing has a link back
 * into the app — carrier wins if an account somehow has both.
 */
export async function getHeaderUser(): Promise<HeaderUser | null> {
  const s = await getSession();
  if (!s) return null;
  return safeHeaderLookup(async () => {
    const [account, carrier, customer] = await Promise.all([
      prisma.account.findUnique({ where: { id: s.accountId }, select: { name: true, companyName: true } }),
      prisma.carrier.findUnique({ where: { accountId: s.accountId }, select: { id: true } }),
      prisma.customer.findUnique({ where: { accountId: s.accountId }, select: { id: true } }),
    ]);
    const home = carrier ? 'carrier' : customer ? 'customer' : null;
    return { name: account?.name ?? null, company: account?.companyName ?? null, home };
  });
}

/**
 * Run a header-identity lookup, degrading to the logged-out header (`null`) on ANY error.
 *
 * The header identity is non-essential chrome — it only decides whether the header shows
 * logged-in (name/company + a link back into the app) vs logged-out. The PUBLIC landing +
 * marketing pages (`/`, `/privacy`, `/terms`, `/panduan/*`) read it server-side at render
 * time, so a transient DB error (a local-Postgres hiccup, a prod DB blip) must NOT propagate
 * and crash the whole page into its error boundary — it falls back to logged-out chrome.
 *
 * `getSession()` stays OUTSIDE this guard on purpose: it is cookie/JWT-only (no DB), and its
 * one failure mode is a missing `SESSION_SECRET` — a hard config error we must NOT mask as
 * "logged out". Extracted + exported so the degradation contract is unit-testable without a DB.
 */
export async function safeHeaderLookup(lookup: () => Promise<HeaderUser | null>): Promise<HeaderUser | null> {
  try {
    return await lookup();
  } catch (err) {
    log.warn({ err }, 'header identity lookup failed; degrading to logged-out header');
    return null;
  }
}
