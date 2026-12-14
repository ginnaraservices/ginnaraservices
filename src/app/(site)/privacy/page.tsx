import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";
import Link from "next/link";
import { PageHero, Prose } from "@/components/pages/PageHero";
import { LegalNav } from "@/components/pages/ContentPages";
import { businessLine, LEGAL } from "@/data/legal";

export const metadata: Metadata = pageMeta({ title: "Privacy policy", description: "How Ginnara Cleaning Service collects, uses and protects your personal information, and your rights under UK data protection law.", path: "/privacy" });

const SHARED: [string, string][] = [
  ["Your cleaner", "Your name, address, phone number and booking details (including your notes), so they can do the job."],
  ["Stripe", "Takes card payments and refunds and stores your card securely. We only keep the card brand, last 4 digits and expiry date to show you which card is saved."],
  ["Supabase", "Hosts our database and handles secure sign-in."],
  ["Vercel", "Hosts the website."],
  ["Resend", "Sends our emails (booking confirmations, reminders, payment notices)."],
  ["Google", "Only if you choose “Continue with Google”: confirms your name and email address."],
  ["postcodes.io", "Checks that we cover your area. Only the postcode is sent — never your name, address or contact details."],
  ["WhatsApp (Meta)", "Only if you message us on WhatsApp, for example for a quote."],
];

export default function PrivacyPage() {
  return (
    <>
      <PageHero crumb="Privacy" title="Privacy policy" intro={`Last updated ${LEGAL.updated}. How we collect, use and protect your personal information.`} />
      <section className="py-12 lg:py-16">
        <div className="container-site">
          <LegalNav active="privacy" />
          <Prose>
            <h2>1. Who we are</h2>
            <p>
              {businessLine()} is responsible for your personal information (the &quot;data controller&quot;) under UK data protection law (UK GDPR and the Data Protection Act 2018). Contact us about your data at <a href={`mailto:${LEGAL.email}`}>{LEGAL.email}</a> or {LEGAL.phone}.
            </p>

            <h2>2. What we collect</h2>
            <ul>
              <li>
                <strong>Your account:</strong> name, email address, phone number and password. Your password is stored encrypted by our sign-in provider — we can&apos;t see it. If you use Google sign-in, we receive your name and email from Google.
              </li>
              <li>
                <strong>Your bookings:</strong> addresses, dates, times, the service and extras you choose, pets and access details, and any notes you add.
              </li>
              <li>
                <strong>Payments:</strong> card payments are handled by Stripe. We keep Stripe&apos;s reference numbers, the amounts paid or refunded, and your card&apos;s brand, last 4 digits and expiry date. We never see or store your full card number or security code.
              </li>
              <li>
                <strong>Messages:</strong> what you send us through the contact form, by email or on WhatsApp.
              </li>
              <li>
                <strong>Cleaner applications:</strong> name, email, phone, postcode, services, experience, qualifications, availability, a short bio and an optional photo.
              </li>
              <li>
                <strong>Settings:</strong> your reminder and marketing choices.
              </li>
            </ul>

            <h2>3. Why we use it</h2>
            <ul>
              <li>
                <strong>To provide your bookings</strong> (our contract with you): taking payments, matching you with a cleaner, sending confirmations, reminders and payment notices, and handling cancellations and refunds.
              </li>
              <li>
                <strong>To meet legal duties:</strong> keeping payment and accounting records.
              </li>
              <li>
                <strong>For our legitimate interests:</strong> keeping accounts and payments secure, preventing fraud, answering your questions and improving our service.
              </li>
              <li>
                <strong>With your consent:</strong> marketing emails, only if you&apos;ve agreed. You can switch these off at any time in My account → Settings.
              </li>
            </ul>
            <p>We don&apos;t sell your personal information, and we don&apos;t use it for advertising.</p>

            <h2>4. Who we share it with</h2>
            <p>We only share what each one needs:</p>
            <div className="not-prose my-4 overflow-x-auto rounded-2xl border border-line">
              <table className="w-full text-left text-[15px]">
                <tbody>
                  {SHARED.map(([who, what]) => (
                    <tr key={who} className="border-b border-line last:border-0">
                      <th className="w-40 bg-cream-2 px-4 py-3 align-top font-semibold">{who}</th>
                      <td className="px-4 py-3 text-ink-soft">{what}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p>Some of these providers may store data outside the UK, for example in the EU or the USA. When they do, they protect it with the safeguards UK law requires, such as approved data transfer agreements.</p>

            <h2>5. How long we keep it</h2>
            <ul>
              <li>Your account: until you delete it.</li>
              <li>Booking and payment records: up to 6 years, because UK tax and accounting rules require it. These are kept even if you delete your account.</li>
              <li>Messages and cleaner applications: as long as we need them to deal with your request, and you can ask us to delete them.</li>
            </ul>

            <h2>6. Your rights</h2>
            <p>You have the right to:</p>
            <ul>
              <li>ask for a copy of the information we hold about you;</li>
              <li>ask us to correct or delete it;</li>
              <li>object to, or ask us to limit, how we use it;</li>
              <li>ask for your information in a format you can take elsewhere;</li>
              <li>withdraw your consent to marketing at any time.</li>
            </ul>
            <p>
              Email <a href={`mailto:${LEGAL.email}`}>{LEGAL.email}</a> to use these rights. We&apos;ll reply within one month. You can also delete your account yourself in My account → Settings. If you&apos;re unhappy with how we handle your data, you can complain to the Information Commissioner&apos;s Office (ICO) at{" "}
              <a href="https://ico.org.uk/make-a-complaint/" target="_blank" rel="noopener noreferrer">
                ico.org.uk
              </a>{" "}
              or on 0303 123 1113.
            </p>

            <h2>7. Keeping it safe</h2>
            <p>The website uses an encrypted connection (HTTPS). Your data is stored with secure providers, access is limited to staff who need it, and card details are held only by Stripe.</p>

            <h2>8. Cookies</h2>
            <p>
              We only use cookies that the website needs to work — no advertising or analytics cookies. See our <Link href="/cookies">Cookie policy</Link> for the full list.
            </p>

            <h2>9. Changes</h2>
            <p>We may update this policy from time to time. The date at the top shows when it last changed.</p>
          </Prose>
        </div>
      </section>
    </>
  );
}
