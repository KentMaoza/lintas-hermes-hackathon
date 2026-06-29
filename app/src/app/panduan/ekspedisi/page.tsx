import type { Metadata } from 'next';
import Link from 'next/link';
import { SiteHeader } from '@/components/SiteHeader';
import { SiteFooter } from '@/components/SiteFooter';
import { EkspedisiReveal } from '@/components/marketing/EkspedisiReveal';
import { getHeaderUser } from '@/lib/header-user';
import { isCurrentUserAdmin } from '@/lib/auth';
import { SITE_URL } from '@/lib/site';
import '../../marketing.css';

export const metadata: Metadata = {
  title: 'Carrier onboarding guide',
  description:
    'Own trucks? Register your fleet on Lintas, write rates naturally, then receive matching orders. As easy as WhatsApp, free to join, and paid safely through a 50% deposit system.',
  alternates: { canonical: '/panduan/ekspedisi' },
};

// Carrier-recruitment HowTo (the 4 join steps) + breadcrumb, matching the /panduan schema discipline.
const JSONLD = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE_URL}/` },
        { '@type': 'ListItem', position: 2, name: 'Carrier onboarding guide', item: `${SITE_URL}/panduan/ekspedisi` },
      ],
    },
    {
      '@type': 'HowTo',
      name: 'How to join Lintas as a carrier partner',
      description: 'Four steps to register your fleet on Lintas and start receiving matching orders.',
      step: [
        { '@type': 'HowToStep', position: 1, name: 'Register your trucks', text: 'Choose your truck types and capacities. Have many units? Add more.' },
        { '@type': 'HowToStep', position: 2, name: 'Write your rates naturally', text: 'Write prices the way you explain them to customers in chat. Lintas turns them into a clean rate list.' },
        { '@type': 'HowToStep', position: 3, name: 'Add driver and STNK data', text: 'Do it once as assurance so customers can trust you with valuable cargo.' },
        { '@type': 'HowToStep', position: 4, name: 'Agree and join', text: 'Read the partnership points, agree, and your fleet can start receiving orders.' },
      ],
    },
  ],
};

const Check = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M20 6 9 17l-5-5" />
  </svg>
);

export default async function PanduanEkspedisiPage() {
  const [user, isAdmin] = await Promise.all([getHeaderUser(), isCurrentUserAdmin()]);
  return (
    <div className="site has-mobilebar">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(JSONLD) }} />
      <SiteHeader user={user} isAdmin={isAdmin} />

      <main className="guide">
        {/* HERO */}
        <section className="ghero">
          <div className="wrap reveal">
            <span className="eyebrow">Carrier onboarding guide</span>
            <h1>Own trucks? Let customers come to you.</h1>
            <p className="lede">
              No need to wait for one-off order calls or drive around looking for loads. Register your fleet once,
              and matching orders are sent straight to you. As simple as WhatsApp.
            </p>
            <div className="cta-row">
              <Link className="btn" href="/gabung">Join now <span className="ar">&rarr;</span></Link>
            </div>
            <div className="cta-note">Free. Just 5 minutes. No tech skills needed.</div>
            <div className="chips">
              <span className="chip"><Check /> As easy as WhatsApp</span>
              <span className="chip"><Check /> Free to join</span>
              <span className="chip"><Check /> 50% deposit upfront, balance on arrival</span>
            </div>
          </div>
        </section>

        {/* STEPS */}
        <section className="block">
          <div className="wrap">
            <div className="sec-head reveal">
              <span className="eyebrow">How to join</span>
              <h2>Four steps, done.</h2>
              <p>As simple as saving a new contact on your phone. No complicated forms, no confusing tables.</p>
            </div>
            <div className="steps reveal">
              <div className="step">
                <div className="num">1</div>
                <div className="body">
                  <h3>Register your trucks</h3>
                  <p>Tap the truck types you own, from CDD to lowbed. Sizes and capacities are prepared; you just check them. Have many units? Add more quickly.</p>
                  <span className="ez"><Check /> No heavy typing</span>
                </div>
              </div>
              <div className="step">
                <div className="num">2</div>
                <div className="body">
                  <h3>Write your rates naturally</h3>
                  <p>Write prices the way you usually explain them to customers in chat. For example, &ldquo;Lowbed Balikpapan Samarinda 13 million&rdquo;. Lintas turns it into a clean rate list.</p>
                  <span className="ez"><Check /> No complicated tables</span>
                </div>
              </div>
              <div className="step">
                <div className="num">3</div>
                <div className="body">
                  <h3>Add driver &amp; STNK data</h3>
                  <p>Do it once as assurance so customers can trust you with valuable cargo. Your data is safe and used only for verification.</p>
                  <span className="ez"><Check /> Safe, enter once</span>
                </div>
              </div>
              <div className="step">
                <div className="num">4</div>
                <div className="body">
                  <h3>Agree and join</h3>
                  <p>Read the short partnership points, agree, and you are done. Your fleet becomes active and ready to receive orders. Free, with no registration fee.</p>
                  <span className="ez"><Check /> Active the same day</span>
                </div>
              </div>
            </div>
            <div className="payoff reveal">
              <div className="pic">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M21 11.5a8.38 8.38 0 0 1-8.5 8.5 8.5 8.5 0 0 1-3.8-.9L3 21l1.9-5.7a8.5 8.5 0 0 1-.9-3.8A8.38 8.38 0 0 1 12.5 3 8.5 8.5 0 0 1 21 11.5z" />
                </svg>
              </div>
              <div>
                <h3>Done. Now orders come to you.</h3>
                <p>Customers that match your trucks and rates come in automatically. You can chat or call them directly inside the app, just like WhatsApp.</p>
              </div>
            </div>
          </div>
        </section>

        {/* BENEFITS */}
        <section className="block surface-2">
          <div className="wrap">
            <div className="sec-head reveal">
              <span className="eyebrow">What you get</span>
              <h2>Work gets lighter.</h2>
            </div>
            <div className="bens reveal">
              <div className="ben">
                <div className="bic">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M22 12h-6l-2 3h-4l-2-3H2" />
                    <path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" />
                  </svg>
                </div>
                <h3>Customers come to you</h3>
                <p>Orders that match your trucks and rates arrive automatically. Stop driving around and calling for loads.</p>
              </div>
              <div className="ben">
                <div className="bic">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <rect x="4" y="2" width="16" height="20" rx="2" />
                    <path d="M8 6h8M8 10h8M8 14h3M8 18h3" />
                    <path d="M15 15l1.5 1.5L19 14" />
                  </svg>
                </div>
                <h3>Pricing calculates itself</h3>
                <p>Write rates once and customer prices calculate automatically for every order. No need to calculate again.</p>
              </div>
              <div className="ben">
                <div className="bic">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <rect x="1" y="7" width="22" height="10" rx="5" />
                    <circle cx="16" cy="12" r="3" />
                  </svg>
                </div>
                <h3>Set units with one tap</h3>
                <p>Ready to roll or fully booked? Toggle one button, just like updating unit availability in a WhatsApp group.</p>
              </div>
              <div className="ben">
                <div className="bic">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M12 2 4 5v6c0 5 3.5 9 8 11 4.5-2 8-6 8-11V5z" />
                    <path d="M9 12l2 2 4-4" />
                  </svg>
                </div>
                <h3>Get paid safely</h3>
                <p>The customer pays a 50% deposit upfront and the balance on arrival, then Lintas passes payment to you. No registration fee, no monthly fee.</p>
              </div>
            </div>
          </div>
        </section>

        {/* FINAL CTA */}
        <section className="block surface-2">
          <div className="wrap">
            <div className="finalcta reveal">
              <h2>Ready to get loads without the hassle?</h2>
              <p>Register your fleet now and let matching orders come to you.</p>
              <div className="cta-row">
                <Link className="btn" href="/gabung">Join now <span className="ar">&rarr;</span></Link>
              </div>
              <div className="cta-note">Free. Just 5 minutes. No tech skills needed.</div>
            </div>
          </div>
        </section>
      </main>

      {/* Mobile sticky CTA */}
      <nav className="mobilebar" aria-label="Quick action">
        <Link href="/gabung">Join now</Link>
      </nav>

      <SiteFooter />
      <EkspedisiReveal />
    </div>
  );
}
