import type { MetadataRoute } from 'next';
import { SITE_URL } from '@/lib/site';

/**
 * /robots.txt — allow the public marketing surface, keep crawlers off the API and the
 * auth-gated operational routes (they 307 → /masuk for an anonymous crawler anyway; this
 * just saves crawl budget and avoids exposing the ops surface). `/masuk` and
 * `/supir/[joinCode]` are left crawlable on purpose so their page-level `noindex` is seen.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        disallow: ['/api/', '/admin', '/dashboard', '/logout'],
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
