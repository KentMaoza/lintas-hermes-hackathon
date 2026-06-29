import type { MetadataRoute } from 'next';
import { panduanPaths } from '@/lib/panduan';
import { SITE_URL } from '@/lib/site';

// Legal pages carry their own "Terakhir diperbarui" date — keep sitemap lastModified in sync
// so it doesn't churn on every deploy. Bump when the legal copy actually changes.
const LEGAL_UPDATED = new Date('2026-06-01');

/**
 * /sitemap.xml — only the public, indexable, canonical URLs. The auth-gated routes
 * (/kirim, /gabung, /dashboard, /admin, /kirim/[orderId]) redirect to /masuk for a crawler
 * and the no-login /supir/[joinCode] is private, so none of them belong here.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: `${SITE_URL}/`, lastModified: new Date(), changeFrequency: 'weekly', priority: 1 },
    { url: `${SITE_URL}/panduan/ekspedisi`, lastModified: new Date(), changeFrequency: 'monthly', priority: 0.6 },
    ...panduanPaths().map((path) => ({
      url: `${SITE_URL}${path}`,
      lastModified: new Date(),
      changeFrequency: 'monthly' as const,
      priority: 0.6,
    })),
    { url: `${SITE_URL}/privacy`, lastModified: LEGAL_UPDATED, changeFrequency: 'yearly', priority: 0.3 },
    { url: `${SITE_URL}/terms`, lastModified: LEGAL_UPDATED, changeFrequency: 'yearly', priority: 0.3 },
  ];
}
