import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";
import Link from "next/link";
import { PageHero, Prose } from "@/components/pages/PageHero";
import { LegalNav } from "@/components/pages/ContentPages";
import { LEGAL } from "@/data/legal";

export const metadata: Metadata = pageMeta({ title: "Cookie policy", description: "The cookies and browser storage the Ginnara website uses, why we use them and how to control them.", path: "/cookies" });

/** Everything the site stores in your browser — all strictly necessary, so no consent banner is needed (PECR) */
const COOKIES: { name: string; who: string; why: string; kept: string }[] = [
  { name: "sb-…-auth-token", who: "Ginnara (via Supabase)", why: "Keeps you signed in securely.", kept: "Until you sign out, or up to 400 days" },
  { name: "ginnara:v5:session", who: "Ginnara (browser storage)", why: "Remembers your signed-in profile on this device so pages load quickly.", kept: "Until you sign out" },
  { name: "ginnara:v4:booking-draft", who: "Ginnara (browser storage)", why: "Remembers a booking you've started, for example while you sign in.", kept: "Until you close the browser tab" },
  { name: "__stripe_mid", who: "Stripe", why: "Fraud prevention when you pay. Only set on pages where you enter or use a card.", kept: "1 year" },
  { name: "__stripe_sid", who: "Stripe", why: "Fraud prevention during a payment.", kept: "30 minutes" },
];

export default function CookiesPage() {
  return (
    <>
      <PageHero crumb="Cookies" title="Cookie policy" intro={`Last updated ${LEGAL.updated}. The cookies and browser storage this website uses, and why.`} />
      <section className="py-12 lg:py-16">
        <div className="container-site">
          <LegalNav active="cookies" />
          <Prose>
            <h2>What are cookies?</h2>
            <p>Cookies are small files a website saves in your browser. Websites can also use similar &quot;browser storage&quot;. We treat both the same way here.</p>

            <h2>Only the cookies we need</h2>
            <p>
              We only use cookies that are <strong>strictly necessary</strong> for the website to work: keeping you signed in, remembering a booking you&apos;ve started, and keeping card payments safe. We don&apos;t use advertising, tracking or analytics cookies. Because of this, the law doesn&apos;t require us to ask for your consent, so you won&apos;t see a cookie banner.
            </p>

            <h2>The full list</h2>
            <div className="not-prose my-4 overflow-x-auto rounded-2xl border border-line">
              <table className="w-full min-w-[560px] text-left text-[15px]">
                <thead className="bg-cream-2">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Name</th>
                    <th className="px-4 py-3 font-semibold">Set by</th>
                    <th className="px-4 py-3 font-semibold">Why</th>
                    <th className="px-4 py-3 font-semibold">Kept for</th>
                  </tr>
                </thead>
                <tbody>
                  {COOKIES.map((c) => (
                    <tr key={c.name} className="border-t border-line align-top">
                      <td className="px-4 py-3 font-mono text-[13px]">{c.name}</td>
                      <td className="px-4 py-3">{c.who}</td>
                      <td className="px-4 py-3 text-ink-soft">{c.why}</td>
                      <td className="px-4 py-3 text-ink-soft">{c.kept}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p>
              If you choose &quot;Continue with Google&quot;, you briefly go to Google&apos;s own sign-in page, where Google&apos;s cookies and{" "}
              <a href="https://policies.google.com/privacy" target="_blank" rel="noopener noreferrer">
                privacy policy
              </a>{" "}
              apply.
            </p>

            <h2>Turning cookies off</h2>
            <p>You can delete or block cookies in your browser settings at any time. If you do, you&apos;ll be signed out, any booking you&apos;ve started will be lost, and you may not be able to sign in or pay.</p>

            <h2>Questions</h2>
            <p>
              Email <a href={`mailto:${LEGAL.email}`}>{LEGAL.email}</a> or call {LEGAL.phone}. See also our <Link href="/privacy">Privacy policy</Link> and <Link href="/terms">Terms of service</Link>.
            </p>
          </Prose>
        </div>
      </section>
    </>
  );
}
