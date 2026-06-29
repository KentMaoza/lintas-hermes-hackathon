import type { Metadata } from 'next';
import type { CSSProperties } from 'react';
import Link from 'next/link';
import { SiteHeader } from '@/components/SiteHeader';
import { SiteFooter } from '@/components/SiteFooter';
import { LandingInteractive } from '@/components/marketing/LandingInteractive';
import { getHeaderUser } from '@/lib/header-user';
import { isCurrentUserAdmin } from '@/lib/auth';
import { SITE_URL, SITE_EMAIL } from '@/lib/site';
import './marketing.css';

export const metadata: Metadata = {
  alternates: { canonical: '/' },
};

const JSONLD = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'Organization', '@id': `${SITE_URL}/#org`, name: 'Lintas', legalName: 'PT Clippa Media Teknologi',
      url: `${SITE_URL}/`, logo: `${SITE_URL}/icon.svg`, email: SITE_EMAIL,
      description: 'Heavy freight carrier sourcing in Indonesia.', areaServed: 'ID',
      knowsAbout: ['Heavy equipment freight', 'Heavy and bulk cargo transport', 'Kalimantan land logistics', 'Lowbed and tronton truck sourcing', 'Heavy equipment mobilization'],
      contactPoint: { '@type': 'ContactPoint', contactType: 'customer support', email: SITE_EMAIL, areaServed: 'ID', availableLanguage: ['en'] },
    },
    {
      '@type': 'Service', '@id': `${SITE_URL}/#service`, name: 'Heavy freight carrier sourcing',
      serviceType: 'Carrier matching for heavy equipment and heavy cargo transport',
      provider: { '@id': `${SITE_URL}/#org` },
      areaServed: { '@type': 'Place', name: 'Kalimantan, Indonesia' },
      audience: { '@type': 'BusinessAudience', name: 'Cargo owners and carrier fleet owners' },
      url: `${SITE_URL}/`,
      description: 'Lintas matches heavy cargo owners with capable land carriers, from lowbed to tronton fleets, with upfront all-in pricing and tracked position through delivery.',
    },
    { '@type': 'WebSite', '@id': `${SITE_URL}/#site`, url: `${SITE_URL}/`, name: 'Lintas', inLanguage: 'en-ID', publisher: { '@id': `${SITE_URL}/#org` } },
    {
      '@type': 'FAQPage', '@id': `${SITE_URL}/#faq`,
      mainEntity: [
        { '@type': 'Question', name: 'What is Lintas?', acceptedAnswer: { '@type': 'Answer', text: 'Lintas matches heavy cargo owners with suitable land carriers. Share the cargo and destination, and Lintas finds fleet with the right class and capacity, including upfront pricing.' } },
        { '@type': 'Question', name: 'Does Lintas ship by land, sea, or air?', acceptedAnswer: { '@type': 'Answer', text: 'For now, Lintas focuses on land freight by truck, including routes that cross by ferry. Air cargo and sea container shipping are not included yet.' } },
        { '@type': 'Question', name: 'How does Lintas choose the right fleet?', acceptedAnswer: { '@type': 'Answer', text: 'Each unit is registered with truck type, bed size, ton capacity, standard or modified condition, and notes such as tires and terrain capability. From your cargo name, Lintas determines the needed fleet class, matches it to weight and dimensions, then ranks by safe-delivery track record, customer satisfaction, and price.' } },
        { '@type': 'Question', name: 'How does Lintas keep the trip safe?', acceptedAnswer: { '@type': 'Answer', text: 'Before receiving orders, every carrier must register valid driver, SIM, and STNK data. Fleet scores go down for cancellations or unexplained delays, so carriers have an incentive to protect the trip.' } },
        { '@type': 'Question', name: 'Who is responsible if cargo is damaged or lost on the road?', acceptedAnswer: { '@type': 'Answer', text: 'The carrier transporting your cargo is responsible. Each fleet is registered with driver and STNK data, and their safe-delivery track record is visible before you choose.' } },
        { '@type': 'Question', name: 'Is the price final?', acceptedAnswer: { '@type': 'Answer', text: 'The displayed price is all-in and based on your route distance. What you see before booking is what you pay.' } },
        { '@type': 'Question', name: 'When do I pay?', acceptedAnswer: { '@type': 'Answer', text: 'Lintas requires a 50% deposit at booking, with the balance paid after the cargo arrives. The carrier is paid from funds you have already deposited.' } },
        { '@type': 'Question', name: 'I own fleet. How do I join?', acceptedAnswer: { '@type': 'Answer', text: 'Open Join as carrier, register your trucks and capacities, then write rates naturally. Customer orders that match your truck classes come in automatically.' } },
      ],
    },
  ],
};

export default async function Home() {
  const [user, isAdmin] = await Promise.all([getHeaderUser(), isCurrentUserAdmin()]);
  return (
    <div className="site">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(JSONLD) }} />
      <SiteHeader user={user} isAdmin={isAdmin} />

      <main id="top">
        {/* HERO */}
        <section className="hero">
          <div className="wrap hero-grid">
            <div className="reveal">
              <span className="eyebrow">AI sourcing for freight</span>
              <h1>Matching <span className="typed-wrap"><span id="typed-text" aria-live="polite">excavator</span><span className="typed-cursor" aria-hidden="true" /></span> with capable fleet</h1>
              <p className="lede">Save time shipping cargo without WhatsApp chains or one-by-one calls. Share the route and cargo, and LINTAS finds fleet matched to the road conditions.</p>
              <div className="hero-cta">
                <Link className="btn" href="/kirim">Ship cargo <span className="ar">→</span></Link>
                <Link className="btn line" href="/gabung">Join as carrier <span className="ar">→</span></Link>
              </div>
              <div className="store-row">
                <button className="store soon" type="button" disabled aria-label="Lintas app for Google Play, coming soon">
                  <svg className="s-ic" viewBox="0 0 512 512" aria-hidden="true">
                    <path fill="#34A853" d="M58 22 333 184l-66 66z" />
                    <path fill="#4285F4" d="M58 22c-7 4-12 12-12 23v422c0 11 5 19 12 23l205-234z" />
                    <path fill="#FBBC04" d="M420 226l-87-51-72 81 72 72 87-51c18-11 18-40 0-51z" />
                    <path fill="#EA4335" d="M58 490c5 3 12 3 19-1l281-160-66-66z" />
                  </svg>
                  <span className="s-tx"><b>Google Play</b></span>
                  <span className="store-soon">Soon</span>
                </button>
                <button className="store soon" type="button" disabled aria-label="Lintas app for App Store, coming soon">
                  <svg className="s-ic" viewBox="0 0 384 512" aria-hidden="true"><path fill="currentColor" d="M318.7 268.7c-.2-36.7 16.4-64.4 50-84.8-18.8-26.9-47.2-41.7-84.7-44.6-35.5-2.8-74.3 20.7-88.5 20.7-15 0-49.4-19.7-76.4-19.7C63.3 141.2 4 184.8 4 273.5q0 39.3 14.4 81.2c12.8 36.7 59 126.7 107.2 125.2 25.2-.6 43-17.9 75.8-17.9 31.8 0 48.3 17.9 76.4 17.9 48.6-.7 90.4-82.5 102.6-119.3-65.2-30.7-61.7-90-61.7-91.9zM262.1 104.5c27.3-32.4 24.8-61.9 24-72.5-24.1 1.4-52 16.4-67.9 34.9-17.5 19.8-27.8 44.3-25.6 71.9 26.1 2 49.9-11.4 69.5-34.3z" /></svg>
                  <span className="s-tx"><b>App Store</b></span>
                  <span className="store-soon">Soon</span>
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* BENEFITS (bento) */}
        <section className="block alt" id="keunggulan">
          <div className="wrap">
            <div className="sec-head reveal"><h2>Why LINTAS</h2></div>
            <div className="bento reveal">
              <div className="bento-card b1">
                <div className="bc-pad bc-center">
                  <div className="bc-bignum">
                    <svg className="bc-squiggle" viewBox="0 0 254 104" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M112.891 97.7022C140.366 97.0802 171.004 94.6715 201.087 87.5116C210.43 85.2881 219.615 82.6412 228.284 78.2473C232.198 76.3179 235.905 73.9942 239.348 71.3124C241.85 69.2557 243.954 66.7571 245.555 63.9408C249.34 57.3235 248.281 50.5341 242.498 45.6109C239.033 42.7237 235.228 40.2703 231.169 38.3054C219.443 32.7209 207.141 28.4382 194.482 25.534C184.013 23.1927 173.358 21.7755 162.64 21.2989C161.376 21.3512 160.113 21.181 158.908 20.796C158.034 20.399 156.857 19.1682 156.962 18.4535C157.115 17.8927 157.381 17.3689 157.743 16.9139C158.104 16.4588 158.555 16.0821 159.067 15.8066C160.14 15.4683 161.274 15.3733 162.389 15.5286C179.805 15.3566 196.626 18.8373 212.998 24.462C220.978 27.2494 228.798 30.4747 236.423 34.1232C240.476 36.1159 244.202 38.7131 247.474 41.8258C254.342 48.2578 255.745 56.9397 251.841 65.4892C249.793 69.8582 246.736 73.6777 242.921 76.6327C236.224 82.0192 228.522 85.4602 220.502 88.2924C205.017 93.7847 188.964 96.9081 172.738 99.2109C153.442 101.949 133.993 103.478 114.506 103.79C91.1468 104.161 67.9334 102.97 45.1169 97.5831C36.0094 95.5616 27.2626 92.1655 19.1771 87.5116C13.839 84.5746 9.1557 80.5802 5.41318 75.7725C-0.54238 67.7259 -1.13794 59.1763 3.25594 50.2827C5.82447 45.3918 9.29572 41.0315 13.4863 37.4319C24.2989 27.5721 37.0438 20.9681 50.5431 15.7272C68.1451 8.8849 86.4883 5.1395 105.175 2.83669C129.045 0.0992292 153.151 0.134761 177.013 2.94256C197.672 5.23215 218.04 9.01724 237.588 16.3889C240.089 17.3418 242.498 18.5197 244.933 19.6446C246.627 20.4387 247.725 21.6695 246.997 23.615C246.455 25.1105 244.814 25.5605 242.63 24.5811C230.322 18.9961 217.233 16.1904 204.117 13.4376C188.761 10.3438 173.2 8.36665 157.558 7.52174C129.914 5.70776 102.154 8.06792 75.2124 14.5228C60.6177 17.8788 46.5758 23.2977 33.5102 30.6161C26.6595 34.3329 20.4123 39.0673 14.9818 44.658C12.9433 46.8071 11.1336 49.1622 9.58207 51.6855C4.87056 59.5336 5.61172 67.2494 11.9246 73.7608C15.2064 77.0494 18.8775 79.925 22.8564 82.3236C31.6176 87.7101 41.3848 90.5291 51.3902 92.5804C70.6068 96.5773 90.0219 97.7419 112.891 97.7022Z" fill="currentColor" /></svg>
                    <span className="bc-num"><span className="count-up" data-target="50">50</span>%</span>
                  </div>
                  <h3 className="bc-h">Deposit</h3>
                  <p className="bc-p">Pay 50% upfront, balance after cargo arrives.</p>
                </div>
              </div>
              <div className="bento-card b2">
                <div className="bc-pad bc-center">
                  <div className="bc-scan"><span className="chk">✓</span></div>
                  <div className="bc-text">
                    <h3 className="bc-h">Curated fleet</h3>
                    <p className="bc-p">Filtered by class, capacity, and track record. <b><span className="count-up" data-target="97">97</span>% arrive safely.</b></p>
                  </div>
                </div>
              </div>
              <div className="bento-card b3">
                <div className="bc-pad">
                  <div className="bc-chart">
                    <svg viewBox="0 0 230 80" fill="none" xmlns="http://www.w3.org/2000/svg">
                      <line x1="8" y1="73" x2="222" y2="73" stroke="var(--line)" strokeWidth="1.5" />
                      <polyline points="8,66 44,58 80,60 116,40 152,44 188,20 222,9" fill="none" stroke="var(--amber)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
                      <circle cx="222" cy="9" r="5" fill="var(--amber)" />
                    </svg>
                  </div>
                  <div className="bc-text">
                    <h3 className="bc-h">Response &lt; <span className="count-up" data-target="10">10</span> min</h3>
                    <p className="bc-p">Share route and cargo; offers come in within minutes, not days of calling.</p>
                  </div>
                </div>
              </div>
              <div className="bento-card b4">
                <div className="bc-pad bc-split">
                  <div className="bc-left">
                    <div className="bc-ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /></svg></div>
                    <div><h3 className="bc-h">Position tracked to destination</h3><p className="bc-p">Track fleet movement from origin to destination without calling the driver.</p></div>
                  </div>
                  <div className="bc-right">
                    <div className="bc-panel">
                      <div className="bc-dots"><i /><i /><i /></div>
                      <div className="bc-route2"><span className="fill" /><span className="d d0" /><span className="truck" /><span className="d d1" /></div>
                      <div className="bc-rlbl"><span>Banjarmasin</span><span>Batu Licin</span></div>
                      <div className="bc-rstat"><span className="live-pulse">●</span> In transit · ETA 10 hours</div>
                    </div>
                  </div>
                </div>
              </div>
              <div className="bento-card b5">
                <div className="bc-pad bc-split">
                  <div className="bc-left">
                    <div className="bc-ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></svg></div>
                    <div><h3 className="bc-h">Curated carrier network</h3><p className="bc-p">From lowbed to tronton, <b>multiple fleet classes</b> are ready to move cargo.</p></div>
                  </div>
                  <div className="bc-right">
                    <div className="bc-carriers">
                      <div className="bc-carrier r"><span className="bc-name">Karya Logistik</span><span className="bc-av">KL</span></div>
                      <div className="bc-carrier"><span className="bc-av amber">TB</span><span className="bc-name">Trans Borneo</span></div>
                      <div className="bc-carrier r"><span className="bc-name">Nusantara Haul</span><span className="bc-av">NH</span></div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* HOW IT WORKS */}
        <section className="block" id="cara">
          <div className="wrap">
            <div className="sec-head reveal">
              <h2>How it works</h2>
              <p>Set the route and cargo, sourcing runs automatically, then book in one click.</p>
            </div>
            <div className="cara-timeline">
              <div className="cara-ticks-vertical" aria-hidden="true"><div className="ticks-wrapper" /></div>
              <div className="cara-row reveal">
                <div className="cara-col">
                  <div className="step-vertical">
                    <div className="n">1</div>
                    <h3>Route</h3>
                    <p>Choose origin and destination. Lintas calculates land distance and estimated arrival.</p>
                  </div>
                  <div className="step-preview" aria-hidden="true">
                    <div className="mk-head"><span className="mk-ttl">Route</span></div>
                    <div className="mk-route">
                      <div className="mk-pt"><span className="mk-dot ink" /><div><div className="mk-k">Origin</div><div className="mk-v">Banjarmasin</div></div></div>
                      <div className="mk-pt"><span className="mk-dot amber" /><div><div className="mk-k">Destination</div><div className="mk-v">Batu Licin</div></div></div>
                    </div>
                    <div className="mk-facts">
                      <div className="mk-fact"><div className="mk-k">Land distance</div><div className="mk-num">260 km</div></div>
                      <div className="mk-fact"><div className="mk-k">Estimated arrival</div><div className="mk-num">10 hours</div></div>
                    </div>
                  </div>
                </div>
              </div>
              <div className="cara-row reveal">
                <div className="cara-col">
                  <div className="step-vertical">
                    <div className="n">2</div>
                    <h3>Cargo</h3>
                    <p>Name the cargo. Lintas identifies the load type and required fleet class.</p>
                  </div>
                  <div className="step-preview" aria-hidden="true">
                    <div className="mk-head"><span className="mk-ttl">Cargo</span></div>
                    <div className="mk-field">Bulldozer Caterpillar D8T</div>
                    <div className="mk-ai">
                      <span className="mk-ai-dot" />
                      <div><div className="mk-k">Auto-detected</div><div className="mk-v">Lowbed / multi-axle trailer</div></div>
                    </div>
                  </div>
                </div>
              </div>
              <div className="cara-row reveal">
                <div className="cara-col">
                  <div className="step-vertical">
                    <div className="n">3</div>
                    <h3>Sourcing</h3>
                    <p>Lintas filters capable matching carriers, then ranks them for easy comparison.</p>
                  </div>
                  <div className="step-preview" aria-hidden="true">
                    <div className="mk-head"><span className="mk-ttl">Sourcing</span><span className="mk-pill">2 matches</span></div>
                    <div className="mk-offer best">
                      <div><div className="mk-v">Karya Logistik Nusantara</div><div className="mk-k">Score 92</div></div>
                      <div className="mk-price">Rp 4.8M</div>
                    </div>
                    <div className="mk-offer">
                      <div><div className="mk-v">Trans Borneo Jaya</div><div className="mk-k">Score 86</div></div>
                      <div className="mk-price">Rp 5.2M</div>
                    </div>
                  </div>
                </div>
              </div>
              <div className="cara-row reveal">
                <div className="cara-col">
                  <div className="step-vertical">
                    <div className="n">4</div>
                    <h3>Booking</h3>
                    <p>Book in one click. 50% deposit upfront, balance when cargo arrives. Lintas pays the carrier afterward.</p>
                  </div>
                  <div className="step-preview" aria-hidden="true">
                    <div className="mk-head"><span className="mk-ttl">Booking</span><span className="mk-badge ok">✓ Confirmed</span></div>
                    <div className="mk-sum">
                      <div className="mk-row"><span className="mk-k">Fleet</span><span className="mk-v">Lowbed · Karya Logistik</span></div>
                      <div className="mk-row"><span className="mk-k">All-in price</span><span className="mk-num">Rp 4.8M</span></div>
                    </div>
                    <div className="mk-pay">● 50% deposit, balance when cargo arrives</div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* SOURCING EXPLAINER */}
        <section className="block alt" id="sourcing">
          <div className="wrap sourcing-layout">
            <div className="src-info reveal">
              <span className="eyebrow">Smart sourcing</span>
              <h2>Sourcing made<br />fast, easy, and accurate</h2>
              <p>Lintas knows which fleet can actually handle the load, not just which one exists. Every offer goes through the same four stages before it reaches the customer.</p>
            </div>
            <div className="src-grid-cards reveal">
              <div className="src-card">
                <div className="src-card-illustration">
                  <div className="ill-cargo">
                    <div className="cargo-box">📦</div>
                    <span className="tag-floating tag-left">Lowbed</span>
                    <span className="tag-floating tag-right">Tanker</span>
                    <span className="tag-floating tag-bottom">Tronton</span>
                  </div>
                </div>
                <h3>1. Understand the load</h3>
                <p>From cargo name and weight, Lintas identifies the load type and right fleet class.</p>
              </div>
              <div className="src-card">
                <div className="src-card-illustration">
                  <div className="ill-spec">
                    <div className="spec-row"><span className="spec-k">40 ton</span><span className="spec-ck">✓</span></div>
                    <div className="spec-row"><span className="spec-k">380 hp</span><span className="spec-ck">✓</span></div>
                    <div className="spec-row"><span className="spec-k">6×4 axle</span><span className="spec-ck">✓</span></div>
                  </div>
                </div>
                <h3>2. Filter fleet</h3>
                <p>Ton capacity, standard or modified engine power, and terrain-suitable tires are matched first. Only capable fleet passes.</p>
              </div>
              <div className="src-card">
                <div className="src-card-illustration">
                  <div className="ill-sort">
                    <div className="sort-bar"><span className="sb-label">Safe</span><div className="sb-track"><div className="sb-fill" style={{ '--w': '96%', background: 'var(--go)' } as CSSProperties} /></div></div>
                    <div className="sort-bar"><span className="sb-label">Satisfied</span><div className="sb-track"><div className="sb-fill" style={{ '--w': '88%', background: 'var(--go)' } as CSSProperties} /></div></div>
                    <div className="sort-bar"><span className="sb-label">Price</span><div className="sb-track"><div className="sb-fill" style={{ '--w': '64%', background: 'var(--amber)' } as CSSProperties} /></div></div>
                  </div>
                </div>
                <h3>3. Rank the best</h3>
                <p>Qualified fleet is ranked by safe-arrival track record, customer satisfaction, then price.</p>
              </div>
              <div className="src-card">
                <div className="src-card-illustration">
                  <div className="ill-route">
                    <svg className="route-svg" viewBox="0 0 160 80">
                      <path d="M 20 50 Q 80 15 140 50" fill="none" stroke="var(--line)" strokeWidth="2" strokeDasharray="4 4" />
                      <path className="route-draw" d="M 20 50 Q 80 15 140 50" pathLength="100" fill="none" stroke="var(--amber)" strokeWidth="2.4" strokeLinecap="round" />
                      <circle cx="20" cy="50" r="5" fill="var(--ink)" />
                      <circle cx="140" cy="50" r="5" fill="var(--amber)" />
                    </svg>
                    <div className="ill-price-tag">Rp 14.9M</div>
                  </div>
                </div>
                <h3>4. Route-based price</h3>
                <p>The route price is fixed and shown all-in from the start, with no surprise fees.</p>
              </div>
            </div>
          </div>
        </section>

        {/* COMPARISON */}
        <section className="block" id="banding">
          <div className="wrap">
            <div className="sec-head reveal"><h2>Without Lintas vs with Lintas.</h2></div>
            <div className="cmp-grid reveal">
              <div className="cmp-card manual" data-mode="manual">
                <span className="cmp-tag">Without Lintas</span>
                <div className="ad-head">
                  <div className="ad-chev" aria-hidden="true">
                    <svg className="cv cv1" viewBox="0 0 22 22"><path d="M5 8 L11 14 L17 8" /></svg>
                    <svg className="cv cv2" viewBox="0 0 22 22"><path d="M5 8 L11 14 L17 8" /></svg>
                    <span className="ad-done-ic">✓</span>
                  </div>
                  <div className="ad-banner">
                    <svg className="ad-banner-bg" viewBox="0 0 107 15" preserveAspectRatio="none"><path d="M0.445312 0.5H106.103V8.017L99.2813 14.838H0.445312V0.5Z" /></svg>
                    <div className="ad-status"><span className="ad-text">CALLING</span><span className="ad-dots" aria-hidden="true"><i>.</i><i>.</i><i>.</i></span></div>
                  </div>
                </div>
                <div className="ad-sep" />
                <div className="ad-row ad-labels"><div>Progress</div><div>Est. time</div><div>Calls &amp; chats</div></div>
                <div className="ad-row ad-values">
                  <div><div className="ad-bar"><i className="ad-fill" /></div></div>
                  <div><span className="ad-time">± 1 hour</span></div>
                  <div><span className="ad-count">0</span></div>
                </div>
                <div className="ad-foot" />
              </div>
              <div className="cmp-card lintas" data-mode="lintas">
                <span className="cmp-tag">With Lintas</span>
                <div className="ad-head">
                  <div className="ad-chev" aria-hidden="true">
                    <svg className="cv cv1" viewBox="0 0 22 22"><path d="M5 8 L11 14 L17 8" /></svg>
                    <svg className="cv cv2" viewBox="0 0 22 22"><path d="M5 8 L11 14 L17 8" /></svg>
                    <span className="ad-done-ic">✓</span>
                  </div>
                  <div className="ad-banner">
                    <svg className="ad-banner-bg" viewBox="0 0 107 15" preserveAspectRatio="none"><path d="M0.445312 0.5H106.103V8.017L99.2813 14.838H0.445312V0.5Z" /></svg>
                    <div className="ad-status"><span className="ad-text">SOURCING</span><span className="ad-dots" aria-hidden="true"><i>.</i><i>.</i><i>.</i></span></div>
                  </div>
                </div>
                <div className="ad-sep" />
                <div className="ad-row ad-labels"><div>Progress</div><div>Est. time</div><div>Fleet matches</div></div>
                <div className="ad-row ad-values">
                  <div><div className="ad-bar"><i className="ad-fill" /></div></div>
                  <div><span className="ad-time">&lt;10 min</span></div>
                  <div><span className="ad-count">0</span></div>
                </div>
                <div className="ad-foot" />
              </div>
            </div>
            <p className="cmp-note">One-by-one calls vs automatic sourcing. Better fleet fit, much less time.</p>
          </div>
        </section>

        {/* FAQ */}
        <section className="block" id="faq">
          <div className="wrap">
            <div className="sec-head reveal">
              <span className="eyebrow">FAQ</span>
              <h2>Frequently asked questions.</h2>
            </div>
            <div className="faq reveal">
              {[
                ['What is Lintas?', 'Lintas matches heavy cargo owners with suitable land carriers. Share the cargo and destination, and Lintas finds fleet with the right class and capacity, including upfront pricing.'],
                ['Does Lintas ship by land, sea, or air?', 'For now, Lintas focuses on land freight by truck, including routes that cross by ferry. Air cargo and sea container shipping are not included yet.'],
                ['How does Lintas choose the right fleet?', 'Each unit is registered with truck type, bed size, ton capacity, standard or modified condition, and notes such as tires and terrain capability. From your cargo name, Lintas determines the needed fleet class, matches it to weight and dimensions, then ranks by safe-delivery track record, customer satisfaction, and price.'],
                ['How does Lintas keep the trip safe?', 'Before receiving orders, every carrier must register valid driver, SIM, and STNK data. Fleet scores go down for cancellations or unexplained delays, so carriers have an incentive to protect the trip.'],
                ['Who is responsible if cargo is damaged or lost on the road?', 'The carrier transporting your cargo is responsible. Each fleet is registered with driver and STNK data, and their safe-delivery track record is visible before you choose.'],
                ['Is the price final?', 'The displayed price is all-in and fixed for that route. What you see before booking is what you pay.'],
                ['When do I pay?', 'Lintas requires a 50% deposit at booking, with the balance paid after the cargo arrives. The carrier is paid from funds you have already deposited.'],
                ['I own fleet. How do I join?', 'Open Join as carrier, register your trucks and capacities, then write rates naturally. Customer orders that match your truck classes come in automatically.'],
              ].map(([q, a]) => (
                <details className="qa" key={q}>
                  <summary><span>{q}</span><span className="ic" aria-hidden="true">+</span></summary>
                  <div className="ans"><p>{a}</p></div>
                </details>
              ))}
            </div>
          </div>
        </section>

        {/* FINAL CTA */}
        <section className="block" id="cta-paths">
          <div className="wrap cta-band reveal">
            <h2 aria-label="Try LINTAS">Try LINTAS</h2>
            <p>Source matching carriers within minutes</p>
            <div className="row">
              <Link className="btn" href="/kirim">Ship cargo <span className="ar">→</span></Link>
              <Link className="btn line" href="/gabung">Join as carrier <span className="ar">→</span></Link>
            </div>
          </div>
        </section>
      </main>

      <SiteFooter />
      <LandingInteractive />
    </div>
  );
}
