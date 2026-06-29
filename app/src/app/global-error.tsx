'use client';

import { useEffect } from 'react';
import { captureClientError } from '@/lib/observability-client';

/**
 * App-level error boundary — replaces the root layout when a render crashes, so it must render its
 * own <html>/<body> with self-contained styles (the app CSS is gone at this point). Reports to
 * Sentry, then shows a plain English fallback (low-literacy: short, one clear action).
 */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    captureClientError(error);
  }, [error]);

  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: '100vh',
          display: 'grid',
          placeItems: 'center',
          background: '#F5F3EF',
          color: '#1E1513',
          fontFamily: 'system-ui, -apple-system, sans-serif',
          padding: 24,
        }}
      >
        <div style={{ maxWidth: 420, textAlign: 'center' }}>
          <h1 style={{ fontSize: 22, margin: '0 0 8px' }}>Something went wrong</h1>
          <p style={{ margin: '0 0 20px', lineHeight: 1.5 }}>Sorry, something went wrong. Try reloading the page.</p>
          <button
            onClick={() => reset()}
            style={{ background: '#F96E43', color: '#fff', border: 0, borderRadius: 10, padding: '12px 20px', fontSize: 16, fontWeight: 600, cursor: 'pointer' }}
          >
            Try again
          </button>
        </div>
      </body>
    </html>
  );
}
