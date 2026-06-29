'use client';

import { useRouter } from 'next/navigation';
import { clearDriverCode } from '@/app/supir/saved-code';

/**
 * "Sign out / change code" (P3) — the no-login logout analog. Clears the saved code and returns to the
 * code-entry form. On the invalid-code card this is also what breaks a redirect loop: the entry form
 * auto-redirects to a saved code, so a revoked code needs an explicit "clear + re-enter" path.
 */
export function SwitchCode({ label = 'Sign out / change code', ghost = true }: { label?: string; ghost?: boolean }) {
  const router = useRouter();
  return (
    <button
      className={`btn ${ghost ? 'ghost ' : ''}block`}
      onClick={() => { clearDriverCode(); router.push('/supir'); }}
    >
      {label}
    </button>
  );
}
