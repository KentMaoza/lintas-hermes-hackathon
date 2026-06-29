import Link from 'next/link';
import { AppHeader } from '@/components/AppHeader';

/**
 * Custom 404 (Bahasa) — replaces Next.js's stock English "This page could not be
 * found." The app is Bahasa-only for a low-literacy audience, so a stray English
 * page is off-brand and gives no way back. Mirrors the header/card/btn pattern used
 * across the app (see masuk/page.tsx). Server component — just a link home.
 */
export default function NotFound() {
  return (
    <>
      <AppHeader sub="Page not found" />

      <div className="wrap" style={{ maxWidth: 460 }}>
        <section style={{ padding: '40px 0 8px' }}>
          <div className="eyebrow">404</div>
          <h2 className="title">Page not found</h2>
          <p className="lede">The page you are looking for does not exist or has moved. Check the link again.</p>
        </section>

        <div className="card">
          <Link className="btn block" href="/">← Back to home</Link>
        </div>
      </div>
    </>
  );
}
