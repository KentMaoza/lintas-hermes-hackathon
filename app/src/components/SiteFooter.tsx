import Link from 'next/link';
import { FooterWordmark } from './BrandMark';
import { SITE_EMAIL } from '@/lib/site';

/**
 * Marketing footer — follows index.html's canonical lockup (full SVG wordmark + the mono
 * "AI SOURCING · HEAVY LOGISTICS" tagline line), shared across /, /privacy, /terms. Nav
 * anchors are absolute to the landing so they resolve from any route. Legal-entity casing
 * standardised to title case "PT Clippa Media Teknologi" (matches the legal body copy).
 */
export function SiteFooter() {
  return (
    <footer>
      <div className="wrap">
        <div className="foot-grid">
          <div className="foot-brand">
            <FooterWordmark />
            <div className="tagline">Heavy cargo, the right fleet.</div>
            <div className="dom"><a href={`mailto:${SITE_EMAIL}`}>{SITE_EMAIL}</a></div>
            <div className="foot-social">
              <a href="https://instagram.com" target="_blank" rel="noopener noreferrer" aria-label="Instagram">
                <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
                  <rect x="2" y="2" width="20" height="20" rx="5" ry="5" />
                  <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z" />
                  <line x1="17.5" y1="6.5" x2="17.51" y2="6.5" />
                </svg>
              </a>
              <a href="https://linkedin.com" target="_blank" rel="noopener noreferrer" aria-label="LinkedIn">
                <svg width="18" height="18" fill="currentColor" viewBox="0 0 24 24">
                  <path d="M19 0h-14c-2.761 0-5 2.239-5 5v14c0 2.761 2.239 5 5 5h14c2.762 0 5-2.239 5-5v-14c0-2.761-2.238-5-5-5zm-11 19h-3v-11h3v11zm-1.5-12.268c-.966 0-1.75-.779-1.75-1.75s.784-1.75 1.75-1.75 1.75.779 1.75 1.75-.784 1.75-1.75 1.75zm13.5 12.268h-3v-5.604c0-3.368-4-3.113-4 0v5.604h-3v-11h3v1.765c1.396-2.586 7-2.777 7 2.476v6.759z" />
                </svg>
              </a>
            </div>
          </div>
          <div className="foot-links">
            <div className="foot-col">
              <h4>Start</h4>
              <Link href="/kirim">Ship cargo</Link>
              <Link href="/gabung">Join as carrier</Link>
              <Link href="/panduan/ekspedisi">Carrier guide</Link>
            </div>
            <div className="foot-col">
              <h4>Lintas</h4>
              <Link href="/#cara">How it works</Link>
              <Link href="/#sourcing">Sourcing</Link>
              <Link href="/panduan/trucks">Truck guide</Link>
              <Link href="/#faq">FAQ</Link>
            </div>
            <div className="foot-col">
              <h4>App</h4>
              <a className="store-badge" href="#" aria-label="Download on Google Play Store">
                <svg width="20" height="22" viewBox="0 0 512 512" aria-hidden="true">
                  <path fill="#34A853" d="M58 22 333 184l-66 66z" />
                  <path fill="#4285F4" d="M58 22c-7 4-12 12-12 23v422c0 11 5 19 12 23l205-234z" />
                  <path fill="#FBBC04" d="M420 226l-87-51-72 81 72 72 87-51c18-11 18-40 0-51z" />
                  <path fill="#EA4335" d="M58 490c5 3 12 3 19-1l281-160-66-66z" />
                </svg>
                <span className="sb-t"><span className="sb-lg">Google Play</span></span>
              </a>
            </div>
          </div>
        </div>
        <div className="foot-base">
          <span>© 2026 Lintas. All rights reserved. Managed by PT Clippa Media Teknologi</span>
          <div className="foot-legal">
            <Link href="/privacy">Privacy Policy</Link>
            <Link href="/terms">Terms of Service</Link>
          </div>
        </div>
      </div>
    </footer>
  );
}
