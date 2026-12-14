import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";
import Link from "next/link";
import { PageHero, Prose } from "@/components/pages/PageHero";
import { LegalNav } from "@/components/pages/ContentPages";
import { businessLine, LEGAL } from "@/data/legal";

export const metadata: Metadata = pageMeta({ title: "Terms of service", description: "The terms for booking a Ginnara cleaning: how bookings, payments, rescheduling, cancellations and refunds work.", path: "/terms" });

export default function TermsPage() {
  return (
    <>
      <PageHero crumb="Terms" title="Terms of service" intro={`Last updated ${LEGAL.updated}. Please read these terms before you book — they explain how bookings, payments, cancellations and refunds work.`} />
      <section className="py-12 lg:py-16">
        <div className="container-site">
          <LegalNav active="terms" />
          <Prose>
            <h2>1. Who we are</h2>
            <p>
              This website is run by {businessLine()} (&quot;Ginnara&quot;, &quot;we&quot;, &quot;us&quot;). You can contact us at <a href={`mailto:${LEGAL.email}`}>{LEGAL.email}</a> or {LEGAL.phone}. By creating an account or booking a cleaning, you agree to these terms.
            </p>

            <h2>2. Your account</h2>
            <ul>
              <li>Please give us accurate details, including a phone number we can reach you on, and keep them up to date in My account.</li>
              <li>Keep your password private. You&apos;re responsible for bookings made from your account.</li>
              <li>You can delete your account at any time in My account → Settings.</li>
            </ul>

            <h2>3. Booking a cleaning</h2>
            <ul>
              <li>You choose the service, length, date and time, and pay as explained in section 4. You&apos;ll get a confirmation email with your booking reference.</li>
              <li>We then match you with a vetted cleaner and confirm them within 12 hours. You&apos;ll see your cleaner in My account.</li>
              <li>If we can&apos;t find a cleaner for your chosen time, we&apos;ll offer you another time or a full refund.</li>
              <li>Regular plans (weekly, every 2 weeks or monthly) continue until you cancel them. Each cleaning in a plan is its own booking.</li>
              <li>Plumbing, moving and move-out services are quoted individually over WhatsApp and aren&apos;t booked or paid on this website.</li>
            </ul>

            <h2>4. Prices and payment</h2>
            <ul>
              <li>Prices are in pounds sterling (£) and include our service fee. The total is shown before you pay.</li>
              <li>
                <strong>One-time cleaning:</strong> you pay the full price when you book.
              </li>
              <li>
                <strong>Regular plan:</strong> you pay for your first cleaning when you book. Each later cleaning is charged automatically to your saved card 24 hours before it starts, for that cleaning&apos;s price. By booking a plan you authorise these charges. You can change your card or cancel the plan at any time in My account.
              </li>
              <li>
                <strong>If a payment fails:</strong> we&apos;ll email you and try again at about 12 and 6 hours before the cleaning. You can also pay with another card using &quot;Pay now&quot; in My account. If the cleaning still isn&apos;t paid 4 hours before it starts, that cleaning is cancelled. Only that cleaning is cancelled — the rest of your plan continues.
              </li>
              <li>Payments are processed securely by Stripe. Ginnara never sees or stores your full card number.</li>
              <li>Discount codes can be used once per booking, may have a minimum spend and can&apos;t be exchanged for cash.</li>
            </ul>

            <h2>5. Cancelling and rescheduling</h2>
            <ul>
              <li>Cancel more than 24 hours before the start time: free — you&apos;re not charged, or you get a full refund.</li>
              <li>Cancel from 24 hours down to 4 hours before the start time: 50% of the booking price is refunded (a 50% cancellation fee). If the cleaning hadn&apos;t been charged yet, only the 50% fee is charged.</li>
              <li>Cancel less than 4 hours before the start time: no refund.</li>
              <li>In a regular plan, you can cancel a single cleaning and keep your plan, or cancel the whole plan. Every upcoming cleaning is then cancelled under the rules above.</li>
              <li>You can reschedule free of charge up to 24 hours before the start time. After that, the booking can only be cancelled under the rules above.</li>
              <li>If your cleaner cancels or doesn&apos;t arrive, we&apos;ll offer you a replacement or a full refund.</li>
              <li>Refunds go back to the card you paid with. They usually arrive within 5–10 working days, depending on your bank.</li>
            </ul>

            <h2>6. On the day</h2>
            <ul>
              <li>Please make sure your cleaner can get into the property at the booked time, and tell us about any pets or access instructions when you book.</li>
              <li>Our cleaners don&apos;t bring equipment. Please have a working vacuum cleaner and mop ready. If you add &quot;Cleaning products&quot; to your booking, your cleaner brings products and cloths.</li>
              <li>Please don&apos;t share medical information in your booking notes.</li>
            </ul>

            <h2>7. Satisfaction guarantee</h2>
            <p>If you&apos;re not happy with your clean, contact us within 48 hours and we&apos;ll arrange for a cleaner to come back and put it right at no cost.</p>

            <h2>8. Our cleaners</h2>
            <p>Cleaners who work through Ginnara are self-employed professionals. Each one passes ID, right-to-work, DBS and reference checks before their first job, and must follow our standards.</p>

            <h2>9. Liability</h2>
            <p>We&apos;re not responsible for delays or cancellations caused by events outside our reasonable control. Nothing in these terms limits liability that cannot be limited by law, and your statutory rights as a consumer are not affected.</p>

            <h2>10. Changes to these terms</h2>
            <p>We may update these terms from time to time. The version shown here when you book applies to that booking.</p>

            <h2>11. Contact and law</h2>
            <p>
              Questions or complaints? Email <a href={`mailto:${LEGAL.email}`}>{LEGAL.email}</a>, call {LEGAL.phone}, or use our <Link href="/contact">contact page</Link>. These terms are governed by the law of England and Wales.
            </p>
            <p>
              See also our <Link href="/privacy">Privacy policy</Link> and <Link href="/cookies">Cookie policy</Link>.
            </p>
          </Prose>
        </div>
      </section>
    </>
  );
}
