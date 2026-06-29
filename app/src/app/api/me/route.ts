import { jsonResponse } from '@/lib/json';
import { getHeaderUser } from '@/lib/header-user';

/**
 * The logged-in account's display identity (name + company), for the in-app header "who"
 * block (WhoBlock fetches it). Returns `{ user: null }` when not logged in. Shares
 * `getHeaderUser` with the server-rendered public header.
 *
 * `no-store`: this is per-session identity — never let the browser/HTTP cache reuse one
 * account's response for another (shared phones are the explicit reason logout exists).
 */
export async function GET(): Promise<Response> {
  return jsonResponse({ user: await getHeaderUser() }, { headers: { 'cache-control': 'no-store' } });
}
