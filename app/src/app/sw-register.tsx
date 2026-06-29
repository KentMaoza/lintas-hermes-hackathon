'use client';

import { useEffect } from 'react';

/** Registers the minimal PWA service worker (public/sw.js). No-op if unsupported. */
export function ServiceWorkerRegister() {
  useEffect(() => {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {
        /* registration is best-effort in M0 */
      });
    }
  }, []);
  return null;
}
