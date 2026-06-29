import type { Metadata } from 'next';
import { SiteHeader } from '@/components/SiteHeader';
import { SiteFooter } from '@/components/SiteFooter';
import { getHeaderUser } from '@/lib/header-user';
import { isCurrentUserAdmin } from '@/lib/auth';
import { SITE_EMAIL } from '@/lib/site';
import '../marketing.css';

export const metadata: Metadata = {
  title: 'Privacy Policy',
  description: 'Lintas Privacy Policy. What data we collect, how we use it, retention, and your rights over your personal data.',
  alternates: { canonical: '/privacy' },
};

export default async function PrivacyPage() {
  const [user, isAdmin] = await Promise.all([getHeaderUser(), isCurrentUserAdmin()]);
  return (
    <div className="site">
      <SiteHeader user={user} isAdmin={isAdmin} />

      <main className="legal">
        <span className="eyebrow">Privacy Policy</span>
        <h1 className="ltitle">Privacy Policy Lintas</h1>
        <div className="updated">Last updated June 1, 2026</div>

        <p className="lintro">Lintas is operated by PT Clippa Media Teknologi. This policy explains what data we collect when you use Lintas, how we use it, and your rights over that data. Lintas connects cargo owners with freight fleet owners, so this policy applies to both sides.</p>

        <nav className="toc" aria-label="Table of contents">
          <h2>Table of contents</h2>
          <ol>
            <li><a href="#s1">Who we are</a></li>
            <li><a href="#s2">Data we collect</a></li>
            <li><a href="#s3">How we use data</a></li>
            <li><a href="#s4">Legal basis</a></li>
            <li><a href="#s5">When we share data</a></li>
            <li><a href="#s6">Driver data and identity documents</a></li>
            <li><a href="#s7">International data transfers</a></li>
            <li><a href="#s8">Data security</a></li>
            <li><a href="#s9">Data incident notices</a></li>
            <li><a href="#s10">Data retention</a></li>
            <li><a href="#s11">Your rights</a></li>
            <li><a href="#s12">Cookie</a></li>
            <li><a href="#s13">Data protection contact</a></li>
            <li><a href="#s14">Service for adults and businesses</a></li>
            <li><a href="#s15">Policy changes</a></li>
            <li><a href="#s16">Contact us</a></li>
          </ol>
        </nav>

        <section className="lsec" id="s1">
          <h2><span className="num">1.</span>Who we are</h2>
          <p>Lintas is a freight sourcing platform operated by PT Clippa Media Teknologi. In this policy, Lintas, we, and platform refer to PT Clippa Media Teknologi. You refers to Lintas users, including cargo owners and fleet owners. PT Clippa Media Teknologi acts as the controller of personal data processed through Lintas.</p>
        </section>

        <section className="lsec" id="s2">
          <h2><span className="num">2.</span>Data we collect</h2>
          <p>We collect the following data based on your role in Lintas.</p>
          <h3>Cargo owners</h3>
          <ul>
            <li>Name and contact details, plus company data if you represent a business.</li>
            <li>Cargo, route, and shipping schedule details.</li>
            <li>Order history and shipment-related communications.</li>
          </ul>
          <h3>Fleet owners</h3>
          <ul>
            <li>Business name and contact details.</li>
            <li>Fleet data such as truck type, capacity, and license plate number.</li>
            <li>Driver data such as name, phone number, KTP number, and SIM number.</li>
            <li>Document photos such as KTP and STNK for verification.</li>
            <li>Rates and unit availability status.</li>
          </ul>
          <h3>Technical data for all users</h3>
          <ul>
            <li>Device type, IP address, and log data.</li>
            <li>Cookies and similar technologies.</li>
          </ul>
        </section>

        <section className="lsec" id="s3">
          <h2><span className="num">3.</span>How we use data</h2>
          <ul>
            <li>Match cargo owner orders with suitable fleet.</li>
            <li>Verify fleet and driver identity and eligibility.</li>
            <li>Process and route payments between users.</li>
            <li>Maintain security and prevent fraud.</li>
            <li>Provide support and answer your questions.</li>
            <li>Improve service quality.</li>
            <li>Meet applicable legal obligations.</li>
          </ul>
        </section>

        <section className="lsec" id="s4">
          <h2><span className="num">4.</span>Legal basis</h2>
          <p>We process data based on your consent, the need to provide the service you request, and applicable legal obligations. Personal data processing follows Indonesia Law No. 27 of 2022 on Personal Data Protection.</p>
        </section>

        <section className="lsec" id="s5">
          <h2><span className="num">5.</span>When we share data</h2>
          <p>We do not sell your personal data. We share only the data needed in the following cases.</p>
          <ul>
            <li>Between users in a transaction. When an order is active, the cargo owner and fleet owner can see data needed to complete the order, such as names, contact details, unit details, and driver information.</li>
            <li>Service providers. Payment partners and technology providers that help us run the platform, under confidentiality obligations.</li>
            <li>Legal obligations. When required by law or a lawful request from an authorized authority.</li>
          </ul>
        </section>

        <section className="lsec" id="s6">
          <h2><span className="num">6.</span>Driver data and identity documents</h2>
          <p>We collect driver data and documents such as KTP, SIM, and STNK specifically for verification and trust. This data is not shown to the cargo owner unless an order has been agreed, and then only to the extent needed to complete that order.</p>
        </section>

        <section className="lsec" id="s7">
          <h2><span className="num">7.</span>International data transfers</h2>
          <p>Some data may be stored or processed on technology provider servers located outside Indonesia. If that happens, we take protective measures consistent with Indonesian Personal Data Protection Law so the data remains appropriately protected.</p>
          <p>When you use the map feature to choose a pickup or drop-off point, address search and reverse geocoding for the point you mark on the map are processed through Lintas servers and then forwarded to <strong>Nominatim</strong>, operated by the OpenStreetMap Foundation (<a href="https://www.openstreetmap.org" target="_blank" rel="noreferrer">openstreetmap.org</a>). Because this runs through our server, your device IP address is not sent to Nominatim for this search, and we do not store search keywords or point coordinates in logs. Base map tiles are still loaded directly by your device from OpenStreetMap tile servers, so your IP address is sent to those tile servers. Route distance estimates are calculated using OSRM servers (<a href="https://project-osrm.org" target="_blank" rel="noreferrer">project-osrm.org</a>). These are public services from the OpenStreetMap Foundation and are processed under their privacy policies. No personal identity data, such as name, phone number, or account, is sent to those services.</p>
        </section>

        <section className="lsec" id="s8">
          <h2><span className="num">8.</span>Data security</h2>
          <p>We apply reasonable safeguards to protect data from unauthorized access, loss, or misuse. No system is completely secure, so we also rely on you to keep your account secure.</p>
        </section>

        <section className="lsec" id="s9">
          <h2><span className="num">9.</span>Data incident notices</h2>
          <div className="callout">
            <p style={{ marginBottom: 0 }}>If a personal data protection failure occurs, we will notify you as the data subject and the authorized authority no later than 3 x 24 hours after we become aware of it, in line with Indonesian Personal Data Protection Law. The notice will describe the affected data and the response steps we take.</p>
          </div>
        </section>

        <section className="lsec" id="s10">
          <h2><span className="num">10.</span>Data retention</h2>
          <p>We keep data while your account is active and for as long as needed for the purposes described in this policy.</p>
          <ul>
            <li>Account data is kept while the account is active and for a reasonable period after closure.</li>
            <li>Transaction and financial data is kept to meet legal obligations, generally up to 10 years.</li>
            <li>Verification documents such as KTP, SIM, and STNK are kept while the fleet is registered and for a reasonable period afterward.</li>
          </ul>
          <p>After the retention period ends, we delete or anonymize the data.</p>
        </section>

        <section className="lsec" id="s11">
          <h2><span className="num">11.</span>Your rights</h2>
          <p>Under Indonesian Personal Data Protection Law, you have the right to access your personal data, request correction of inaccurate data, request deletion, withdraw consent, and object to certain processing. To use these rights, contact us at <a href={`mailto:${SITE_EMAIL}`}>{SITE_EMAIL}</a>. We respond to requests within a reasonable period under applicable rules.</p>
        </section>

        <section className="lsec" id="s12">
          <h2><span className="num">12.</span>Cookie</h2>
          <p>We use cookies and similar technologies to maintain sessions, remember preferences, and understand how the service is used. You can manage cookies in your browser, but some features may not work fully.</p>
        </section>

        <section className="lsec" id="s13">
          <h2><span className="num">13.</span>Data protection contact</h2>
          <p>For personal data matters, including questions, rights requests, or incident reports, contact our data protection team at <a href={`mailto:${SITE_EMAIL}`}>{SITE_EMAIL}</a>.</p>
        </section>

        <section className="lsec" id="s14">
          <h2><span className="num">14.</span>Service for adults and businesses</h2>
          <p>Lintas is intended for adult users and business entities. We do not knowingly collect data from children.</p>
        </section>

        <section className="lsec" id="s15">
          <h2><span className="num">15.</span>Policy changes</h2>
          <p>We may update this policy from time to time. The latest version will be shown on this page with the update date. We will notify important changes through reasonable channels.</p>
        </section>

        <section className="lsec" id="s16">
          <h2><span className="num">16.</span>Contact us</h2>
          <p>If you have questions about this policy or your personal data, contact us.</p>
          <div className="contact-card">
            Email: <a href={`mailto:${SITE_EMAIL}`}>{SITE_EMAIL}</a>
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
