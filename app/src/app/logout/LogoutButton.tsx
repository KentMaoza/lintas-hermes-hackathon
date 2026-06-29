'use client';

import { useTransition } from 'react';
import { logout } from './actions';

/**
 * "Sign out" control for customer/carrier/ops surfaces. A tiny form bound to
 * the `logout` server action (clears the session → landing). Disables while pending so
 * a double-tap on a slow connection can't fire twice. Drivers never see this — they're
 * no-login (join code); see logout/actions.ts.
 */
export function LogoutButton({ className = 'btn ghost' }: { className?: string }) {
  const [pending, start] = useTransition();
  // display:contents drops the <form> box so the <button> is the direct flex/grid child of
  // the header/menu — it then sizes + aligns like its sibling links (e.g. full-width in the
  // mobile nav menu) instead of the form wrapping a content-width button.
  return (
    <form action={() => start(() => logout())} style={{ display: 'contents' }}>
      <button type="submit" className={className} disabled={pending} aria-label="Sign out of account">
        {pending ? '…' : 'Sign out'}
      </button>
    </form>
  );
}
