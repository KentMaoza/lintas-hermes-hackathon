import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { SiteHeader } from '@/components/SiteHeader';
import { SiteFooter } from '@/components/SiteFooter';
import { getHeaderUser } from '@/lib/header-user';
import { isCurrentUserAdmin } from '@/lib/auth';
import { resolveUseCase, resolveAll } from '@/lib/panduan';
import { SITE_URL } from '@/lib/site';
import '../../../marketing.css';

// Stable content date — a freshness signal for AI engines; bump when the guide copy changes.
const UPDATED = '2026-06-04';

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const resolved = await resolveUseCase(slug);
  if (!resolved) return {};
  const { useCase, classInfo } = resolved;
  return {
    title: `Truck for ${useCase.label}`,
    description: `Fleet class for shipping ${useCase.label.toLowerCase()} by road in Kalimantan: ${classInfo.label.toLowerCase()}. How to ship, what to prepare, and upfront all-in pricing.`,
    alternates: { canonical: `/panduan/trucks/${slug}` },
  };
}

export default async function UseCasePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [resolved, user, isAdmin, all] = await Promise.all([
    resolveUseCase(slug),
    getHeaderUser(),
    isCurrentUserAdmin(),
    resolveAll(),
  ]);
  if (!resolved) notFound();
  const { useCase, classKey, classInfo } = resolved;
  const siblings = all.filter((r) => r.classKey === classKey && r.useCase.slug !== slug).map((r) => r.useCase);

  const ld = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE_URL}/` },
          { '@type': 'ListItem', position: 2, name: 'Truck guide', item: `${SITE_URL}/panduan/trucks` },
          { '@type': 'ListItem', position: 3, name: `Truck for ${useCase.label}`, item: `${SITE_URL}/panduan/trucks/${slug}` },
        ],
      },
      {
        '@type': 'Article',
        headline: `Truck for ${useCase.label}`,
        inLanguage: 'en-ID',
        about: classInfo.label,
        datePublished: UPDATED,
        dateModified: UPDATED,
        mainEntityOfPage: `${SITE_URL}/panduan/trucks/${slug}`,
        author: { '@type': 'Organization', name: 'Lintas', url: `${SITE_URL}/` },
        publisher: { '@type': 'Organization', name: 'Lintas', url: `${SITE_URL}/` },
        description: `Fleet class and how to ship ${useCase.label.toLowerCase()} by road in Kalimantan.`,
      },
    ],
  };

  return (
    <div className="site">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld) }} />
      <SiteHeader user={user} isAdmin={isAdmin} />

      <main className="legal">
        <nav className="eyebrow" aria-label="Breadcrumb">
          <Link href="/panduan/trucks">Truck guide</Link> / Truck for {useCase.label}
        </nav>
        <h1 className="ltitle">Truck for {useCase.label}</h1>
        <p className="lintro">
          To ship {useCase.label.toLowerCase()} by road, the common fleet class is{' '}
          <strong>{classInfo.label.toLowerCase()}</strong>. {classInfo.tagline} Share the cargo name and weight,
          and Lintas finds capable carriers with upfront all-in pricing.
        </p>

        <section className="lsec">
          <h2>Why {classInfo.label.toLowerCase()}?</h2>
          <p>{classInfo.useFor} {useCase.blurb}</p>
        </section>

        <section className="lsec">
          <h2>What to prepare</h2>
          <ul>
            <li>{useCase.note}</li>
            <li>State cargo weight and dimensions clearly so the fleet class fits.</li>
            <li>Set pickup and unloading points, including road access conditions.</li>
            <li>For oversized or over-dimensional cargo, prepare the required documents and permits.</li>
          </ul>
        </section>

        <section className="lsec">
          <h2>Ship {useCase.label.toLowerCase()} in Kalimantan</h2>
          <p>
            Lintas supports road shipments in Kalimantan, including routes that cross by ferry. Share the route and
            cargo, then review offers from capable carriers.
          </p>
          <div className="contact-card">
            <Link className="btn" href="/kirim">Ship {useCase.label.toLowerCase()} →</Link>
          </div>
        </section>

        {siblings.length > 0 && (
          <section className="lsec">
            <h2>Other guides with the same class</h2>
            <ul>
              {siblings.map((s) => (
                <li key={s.slug}><Link href={`/panduan/trucks/${s.slug}`}>Truck for {s.label}</Link></li>
              ))}
              <li><Link href="/panduan/trucks">See all freight truck classes</Link></li>
            </ul>
          </section>
        )}

        <p className="note" style={{ color: 'var(--muted)', fontSize: 14 }}>
          Final fleet class and price are confirmed during sourcing, based on your cargo weight, dimensions, and route distance.
          Last updated {UPDATED}.
        </p>
      </main>

      <SiteFooter />
    </div>
  );
}
