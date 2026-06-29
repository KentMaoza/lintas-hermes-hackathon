/**
 * The driver's saved join code (P3) — the no-login analog of a session. Persisted in localStorage so
 * a returning driver lands straight on their jobs (the /supir entry form redirects), and cleared by
 * "Keluar / ganti code" (mitigates a shared device). All accesses are window-guarded; imported only
 * by client components.
 */
export const SUPIR_CODE_KEY = 'lintas:supir:code';

export function readDriverCode(): string | null {
  try {
    return window.localStorage.getItem(SUPIR_CODE_KEY);
  } catch {
    return null;
  }
}

export function saveDriverCode(code: string): void {
  try {
    window.localStorage.setItem(SUPIR_CODE_KEY, code);
  } catch {
    /* private mode / storage disabled — the URL still works, just no auto-return */
  }
}

export function clearDriverCode(): void {
  try {
    window.localStorage.removeItem(SUPIR_CODE_KEY);
  } catch {
    /* ignore */
  }
}
