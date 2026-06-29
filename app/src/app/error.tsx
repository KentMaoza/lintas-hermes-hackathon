'use client';

import { useEffect } from 'react';
import { captureClientError } from '@/lib/observability-client';

/**
 * Route-segment error boundary (renders inside the app layout). Reports to Sentry, then shows a
 * plain English retry card (low-literacy: short, one clear action).
 */
export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    captureClientError(error);
  }, [error]);

  return (
    <div style={{ maxWidth: 420, margin: '48px auto', padding: 24, textAlign: 'center' }}>
      <h1 style={{ fontSize: 20, margin: '0 0 8px' }}>Something went wrong</h1>
      <p style={{ margin: '0 0 20px', lineHeight: 1.5 }}>Sorry, this page could not load. Try again.</p>
      <button
        onClick={() => reset()}
        style={{ background: '#F96E43', color: '#fff', border: 0, borderRadius: 10, padding: '12px 20px', fontSize: 16, fontWeight: 600, cursor: 'pointer' }}
      >
        Try again
      </button>
    </div>
  );
}
