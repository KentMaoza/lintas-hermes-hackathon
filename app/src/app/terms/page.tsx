import type { Metadata } from 'next';
import { SiteHeader } from '@/components/SiteHeader';
import { SiteFooter } from '@/components/SiteFooter';
import { getHeaderUser } from '@/lib/header-user';
import { isCurrentUserAdmin } from '@/lib/auth';
import { SITE_EMAIL } from '@/lib/site';
import '../marketing.css';

export const metadata: Metadata = {
  title: 'Terms of Service',
  description: "Lintas Terms of Service. Lintas' role as intermediary, cargo owner and fleet owner duties, payments, claims, and cargo responsibility.",
  alternates: { canonical: '/terms' },
};

export default async function TermsPage() {
  const [user, isAdmin] = await Promise.all([getHeaderUser(), isCurrentUserAdmin()]);
  return (
    <div className="site">
      <SiteHeader user={user} isAdmin={isAdmin} />

      <main className="legal">
        <span className="eyebrow">Terms of Service</span>
        <h1 className="ltitle">Terms of Service Lintas</h1>
        <div className="updated">Last updated June 1, 2026</div>

        <p className="lintro">These terms govern use of the Lintas platform, operated by PT Clippa Media Teknologi. By creating an account or using Lintas, you agree to these terms. Please read them carefully, especially the sections on the role of Lintas, payments, and responsibility for cargo.</p>

        <nav className="toc" aria-label="Table of contents">
          <h2>Table of contents</h2>
          <ol>
            <li><a href="#s1">About Lintas</a></li>
            <li><a href="#s2">Definitions</a></li>
            <li><a href="#s3">Role of Lintas as intermediary</a></li>
            <li><a href="#s4">Accounts and eligibility</a></li>
            <li><a href="#s5">Cargo owner duties</a></li>
            <li><a href="#s6">Fleet owner duties</a></li>
            <li><a href="#s7">Pricing and payment</a></li>
            <li><a href="#s8">Cancellations and refunds</a></li>
            <li><a href="#s9">Cargo responsibility and insurance</a></li>
            <li><a href="#s10">Loss or damage claims</a></li>
            <li><a href="#s11">Force majeure</a></li>
            <li><a href="#s12">Verification, scores, and reputation</a></li>
            <li><a href="#s13">Prohibited use</a></li>
            <li><a href="#s14">Limits of Lintas liability</a></li>
            <li><a href="#s15">Indemnity</a></li>
            <li><a href="#s16">Changes to service and terms</a></li>
            <li><a href="#s17">Account termination</a></li>
            <li><a href="#s18">Governing law and dispute resolution</a></li>
            <li><a href="#s19">Contact us</a></li>
          </ol>
        </nav>

        <section className="lsec" id="s1">
          <h2><span className="num">1.</span>About Lintas</h2>
          <p>Lintas is a platform that matches cargo owners with freight and logistics fleet owners. PT Clippa Media Teknologi operates the platform. In these terms, Lintas, we, and platform refer to PT Clippa Media Teknologi.</p>
        </section>

        <section className="lsec" id="s2">
          <h2><span className="num">2.</span>Definitions</h2>
          <ul>
            <li>Cargo Owner means a user, whether a company or individual, who wants to ship cargo.</li>
            <li>Fleet Owner means a freight or logistics provider that owns and operates transport vehicles.</li>
            <li>Order means a shipment request matched and agreed through Lintas.</li>
          </ul>
        </section>

        <section className="lsec" id="s3">
          <h2><span className="num">3.</span>Role of Lintas as intermediary</h2>
          <div className="callout">
            <p><strong>Lintas is an intermediary.</strong> We match Cargo Owners with Fleet Owners and facilitate payments. Lintas is not a transport company, does not own fleet, and does not carry cargo.</p>
            <p style={{ marginBottom: 0 }}>The transport agreement is made directly between the Cargo Owner and the Fleet Owner. Lintas is not a party to that transport agreement.</p>
          </div>
        </section>

        <section className="lsec" id="s4">
          <h2><span className="num">4.</span>Accounts and eligibility</h2>
          <p>You must be an adult with legal capacity, or represent a valid business entity. You are responsible for keeping your account secure and for all activity under it. The data you provide must be accurate and current.</p>
        </section>

        <section className="lsec" id="s5">
          <h2><span className="num">5.</span>Cargo owner duties</h2>
          <ul>
            <li>Provide accurate cargo, route, and schedule information.</li>
            <li>Make sure the cargo is lawful and may be transported under applicable law.</li>
            <li>Pay according to the agreed price and terms.</li>
            <li>Treat drivers and fleet properly during loading and unloading.</li>
          </ul>
        </section>

        <section className="lsec" id="s6">
          <h2><span className="num">6.</span>Fleet owner duties</h2>
          <ul>
            <li>Provide roadworthy fleet that matches the registered class.</li>
            <li>Make sure drivers are competent and hold valid KTP, SIM, and STNK documents.</li>
            <li>Transport cargo safely and on time according to the agreement.</li>
            <li>Take full responsibility for cargo from pickup until delivery.</li>
            <li>Follow all applicable transport and safety rules.</li>
          </ul>
        </section>

        <section className="lsec" id="s7">
          <h2><span className="num">7.</span>Pricing and payment</h2>
          <p>Pricing follows the rates registered by the Fleet Owner and agreed at order time. The displayed price is all-in. There are no registration fees and no monthly fees for Fleet Owners.</p>
          <div className="callout">
            <p style={{ marginBottom: 0 }}><strong>50% deposit upfront, balance after delivery.</strong> The Cargo Owner pays a deposit of 50% of the all-in price at booking, then pays the remaining 50% after the cargo arrives at the destination. The deposit percentage may change under the applicable policy and will be shown before you pay.</p>
          </div>
          <p>Payments are processed through a licensed payment partner. Billing, holding, and disbursement follow the terms of that licensed partner, and funds are held by the payment partner, not by Lintas.</p>
          <p>After the cargo is received and confirmed, funds are passed to the Fleet Owner through the payment partner, minus the Lintas commission for the completed order. Disbursement is completed within 1-2 business days.</p>
        </section>

        <section className="lsec" id="s8">
          <h2><span className="num">8.</span>Cancellations and refunds</h2>
          <ul>
            <li>Cancellation by the Cargo Owner before fleet departure may incur reasonable costs for preparation already completed.</li>
            <li>Cancellation after fleet departure is calculated based on trip progress and the agreement for the order.</li>
            <li>If the Fleet Owner cancels, the order returns to matching and any unreleased funds are fully returned to the Cargo Owner.</li>
            <li>For failed or partial shipments, related funds are held until the issue is clear, then resolved based on evidence and agreement.</li>
          </ul>
          <p>Refunds are processed through the payment partner to the original payment method within several business days.</p>
        </section>

        <section className="lsec" id="s9">
          <h2><span className="num">9.</span>Cargo responsibility and insurance</h2>
          <div className="callout">
            <p>The Fleet Owner is fully responsible for cargo during transport, from pickup until delivery, including loss, damage, or delay.</p>
            <p style={{ marginBottom: 0 }}>Because Lintas is an intermediary and not a transport company, Lintas is not responsible for cargo loss, damage, or delay during transport.</p>
          </div>
          <p>The Fleet Owner must make sure its fleet is roadworthy and has appropriate protection for the transport type and applicable rules. For high-value cargo, the Cargo Owner and Fleet Owner should agree on cargo insurance before departure. Lintas is not an insurance company and does not bear cargo risk.</p>
        </section>

        <section className="lsec" id="s10">
          <h2><span className="num">10.</span>Loss or damage claims</h2>
          <p>If cargo is lost, damaged, or incomplete, the Cargo Owner must report the claim no later than 3 x 24 hours after the cargo is received.</p>
          <ul>
            <li>Include evidence such as photos, handover records, and supporting documents.</li>
            <li>The Fleet Owner is responsible for valid claims under its cargo responsibility.</li>
            <li>Lintas facilitates the claim process and may hold related fund disbursement until the claim is resolved.</li>
          </ul>
          <p>Claims are handled within a reasonable period.</p>
        </section>

        <section className="lsec" id="s11">
          <h2><span className="num">11.</span>Force majeure</h2>
          <p>Force majeure includes natural disasters, extreme weather, ferry disruption, road closures or restrictions, civil unrest, government policy, and other events outside the reasonable control of the parties.</p>
          <p>An affected party is not considered in breach for delay or failure caused by force majeure, as long as it promptly informs the other party and makes reasonable efforts to reduce the impact. If force majeure continues for a long period, the parties may agree to reschedule or cancel without penalty.</p>
        </section>

        <section className="lsec" id="s12">
          <h2><span className="num">12.</span>Verification, scores, and reputation</h2>
          <p>To maintain trust, Lintas verifies fleet and driver documents and uses scores and reputation based on order history. Unilateral cancellation or unexplained delay may lower the fleet score.</p>
        </section>

        <section className="lsec" id="s13">
          <h2><span className="num">13.</span>Prohibited use</h2>
          <p>You may not use Lintas to transport illegal cargo, hazardous goods without proper authorization, or anything that violates the law. You also may not deceive others, falsify documents, disrupt the system, or harm other users.</p>
        </section>

        <section className="lsec" id="s14">
          <h2><span className="num">14.</span>Limits of Lintas liability</h2>
          <p>Lintas provides the platform as-is and aims to keep it available without interruption, but does not guarantee it will be error-free. To the extent permitted by law, the liability of Lintas for an order is limited to the commission we receive for that order. Lintas is not responsible for indirect losses such as lost profit or lost opportunity.</p>
        </section>

        <section className="lsec" id="s15">
          <h2><span className="num">15.</span>Indemnity</h2>
          <p>You agree to release and indemnify Lintas from claims arising from your breach of these terms or applicable law.</p>
        </section>

        <section className="lsec" id="s16">
          <h2><span className="num">16.</span>Changes to service and terms</h2>
          <p>We may change or discontinue service features and may update these terms. The latest version will be shown on this page with the update date. If you continue using Lintas after changes take effect, you agree to the new terms.</p>
        </section>

        <section className="lsec" id="s17">
          <h2><span className="num">17.</span>Account termination</h2>
          <p>We may suspend or close accounts that violate these terms, violate the law, or endanger other users. You may also stop using Lintas at any time.</p>
        </section>

        <section className="lsec" id="s18">
          <h2><span className="num">18.</span>Governing law and dispute resolution</h2>
          <p>These terms are governed by the laws of the Republic of Indonesia. If a dispute occurs, the parties prioritize good-faith resolution. Cargo claims should first follow the claim process above. If no resolution is reached, disputes are resolved through the applicable legal process in Indonesia.</p>
        </section>

        <section className="lsec" id="s19">
          <h2><span className="num">19.</span>Contact us</h2>
          <p>If you have questions about these terms, contact us.</p>
          <div className="contact-card">
            Email: <a href={`mailto:${SITE_EMAIL}`}>{SITE_EMAIL}</a>
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
