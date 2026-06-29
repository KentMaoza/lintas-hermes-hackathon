import type { Metadata } from 'next';
import Link from 'next/link';
import { SiteHeader } from '@/components/SiteHeader';
import { SiteFooter } from '@/components/SiteFooter';
import { getHeaderUser } from '@/lib/header-user';
import { isCurrentUserAdmin } from '@/lib/auth';
import { groupUseCasesByClass } from '@/lib/panduan';
import { SITE_URL } from '@/lib/site';
import '../../marketing.css';

export const metadata: Metadata = {
  title: 'Heavy freight truck classes and capacity guide',
  description:
    'A guide to truck classes for shipping heavy equipment and heavy cargo by road in Kalimantan: lowbed, long trailer, tronton, flatbed, tanker, and tronton dump.',
  alternates: { canonical: '/panduan/trucks' },
};

const JSONLD = (groups: Awaited<ReturnType<typeof groupUseCasesByClass>>) => ({
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE_URL}/` },
        { '@type': 'ListItem', position: 2, name: 'Truck guide', item: `${SITE_URL}/panduan/trucks` },
      ],
    },
    {
      '@type': 'ItemList',
      name: 'Trucks for different cargo types',
      itemListElement: groups.flatMap((g) =>
        g.items.map((u) => ({ '@type': 'ListItem', name: `Truck for ${u.label}`, url: `${SITE_URL}/panduan/trucks/${u.slug}` })),
      ),
    },
  ],
});

export default async function PanduanTrukHub() {
  const [user, isAdmin, groups] = await Promise.all([getHeaderUser(), isCurrentUserAdmin(), groupUseCasesByClass()]);
  return (
    <div className="site">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(JSONLD(groups)) }} />
      <SiteHeader user={user} isAdmin={isAdmin} />

      <main className="legal">
        <span className="eyebrow">Guide</span>
        <h1 className="ltitle">Heavy freight truck classes and capacity guide</h1>
        <p className="lintro">
          Heavy equipment and heavy cargo move by road across several truck classes. The right class depends on cargo
          weight and size: lowbed trailers for large heavy equipment, tanker trucks for liquids, and so on.
          The right class determines whether the cargo is safe and legal on the road, and what it costs.
        </p>

        <section className="lsec">
          <h2>Truck classes and uses</h2>
          <table className="ptable">
            <thead>
              <tr><th>Truck class</th><th>Best for</th></tr>
            </thead>
            <tbody>
              {groups.map((g) => (
                <tr key={g.classKey}><td>{g.classInfo.label}</td><td>{g.classInfo.useFor}</td></tr>
              ))}
            </tbody>
          </table>
          <p className="note" style={{ color: 'var(--muted)', fontSize: 14 }}>
            Final fleet class and price are confirmed during sourcing, based on your cargo weight, dimensions, and route distance.
          </p>
        </section>

        {groups.map((g) => (
          <section className="lsec" key={g.classKey}>
            <h2>{g.classInfo.label}</h2>
            <p>{g.classInfo.tagline}</p>
            <ul>
              {g.items.map((u) => (
                <li key={u.slug}><Link href={`/panduan/trucks/${u.slug}`}>Truck for {u.label}</Link> · {u.blurb}</li>
              ))}
            </ul>
          </section>
        ))}

        <section className="lsec">
          <h2>Not sure which truck class you need?</h2>
          <p>
            Tell us the cargo name and weight. Lintas determines the fleet class, then finds capable carriers.
            The all-in price appears upfront.
          </p>
          <div className="contact-card">
            <Link className="btn" href="/kirim">Ship cargo →</Link>
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
