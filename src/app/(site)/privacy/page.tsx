import type { Metadata } from "next";
import { PageHero, Prose } from "@/components/pages/PageHero";
import { LegalNav } from "@/components/pages/ContentPages";

export const metadata: Metadata = { title: "Privacy policy" };

export default function PrivacyPage() {
  return (
    <>
      <PageHero crumb="Privacy" title="Privacy policy" intro="How this demo handles your information. Sample content for a frontend prototype." />
      <section className="py-12 lg:py-16">
        <div className="container-site">
          <LegalNav active="privacy" />
          <Prose>
            <h2>Where your data lives</h2>
            <p>
              <strong>This prototype has no server or database.</strong> Everything you enter — accounts, bookings, addresses, messages — is saved in your own browser using localStorage. Nothing is transmitted to Ginnara or any third party.
            </p>
            <h2>What we store</h2>
            <ul>
              <li>Account details you create (name, email, phone, demo password).</li>
              <li>Bookings, saved addresses and preferences.</li>
              <li>Contact form and newsletter submissions, visible only in the demo admin on this device.</li>
            </ul>
            <h2 id="cookies" className="scroll-mt-28">Cookies</h2>
            <p>We only use cookies and browser storage that the website needs to work. They keep you signed in and remember a booking you&apos;ve started. We don&apos;t use advertising or analytics cookies, so there&apos;s nothing to accept or refuse.</p>
            <p>You can delete them at any time in your browser settings. You&apos;ll then be signed out, and any unfinished booking will be lost.</p>
            <p>Contact us at ginnaraservices@gmail.com or +44 7346 739006 with any questions about your data.</p>
            <h2>Postcode checks</h2>
            <p>To confirm we cover your area, we check the postcode you enter with postcodes.io, a free service based on official UK (ONS) postcode data. Only the postcode is sent — never your name, address or contact details.</p>
            <h2>Images</h2>
            <p>Photography is loaded from the Unsplash image CDN. Uploaded profile photos stay in your browser.</p>
            <h2>Deleting your data</h2>
            <p>You can delete your account from Account → Settings, use “Reset demo data” in the admin settings, or clear your browser&apos;s site data at any time.</p>
            <h2>Security notice</h2>
            <p>Demo sign-in is not secure authentication. Do not enter real passwords or personal information you wouldn&apos;t want stored in plain text on this device.</p>
          </Prose>
        </div>
      </section>
    </>
  );
}
