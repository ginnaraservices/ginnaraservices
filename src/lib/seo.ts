import type { Metadata } from "next";
import { DEFAULT_SETTINGS } from "@/data/mock-settings";
import { SITE_URL } from "@/lib/site";

/** The business as the website presents it. One source, so Google and AI search see the same facts everywhere. */
export const BUSINESS = {
  name: DEFAULT_SETTINGS.businessName, // "Ginnara Cleaning Service"
  url: SITE_URL,
  logo: `${SITE_URL}/ginnara-services-logo.webp`,
  phone: DEFAULT_SETTINGS.supportPhone,
  email: DEFAULT_SETTINGS.supportEmail,
  area: "London",
  description:
    "Ginnara Cleaning Service is a London cleaning company. Customers book trusted local cleaners online for regular and one-off home cleaning, office cleaning, deep cleaning, Airbnb turnovers, move-in/move-out cleaning and special event clean-ups.",
};

/**
 * Title, description, canonical address and share-preview details for one public page.
 * `path` is the page's own address, e.g. "/faq" — it becomes the canonical URL on the live domain.
 */
export function pageMeta({ title, description, path, absoluteTitle, noindex }: { title: string; description: string; path: string; absoluteTitle?: boolean; noindex?: boolean }): Metadata {
  return {
    title: absoluteTitle ? { absolute: title } : title,
    description,
    alternates: { canonical: path },
    openGraph: { type: "website", siteName: BUSINESS.name, locale: "en_GB", url: path, title, description },
    twitter: { card: "summary_large_image", title, description },
    ...(noindex ? { robots: { index: false, follow: true } } : {}),
  };
}

/** Search titles and descriptions for each service page (prices match the service settings shown on the page) */
export const SERVICE_SEO: Record<string, { title: string; description: string }> = {
  "residential-cleaning": {
    title: "House Cleaning Services in London — Regular & One-Off",
    description: "House and flat cleaning in London: dusting, vacuuming, mopping, kitchen and bathroom. Regular cleaning £17.50/hr, one-off £20/hr. Same cleaner every visit. Book online.",
  },
  "office-cleaning": {
    title: "Office Cleaning in London — Early, Evening & Weekend",
    description: "Office, studio and shop cleaning in London before or after hours, so work isn't disrupted. Desks, kitchens, washrooms and floors. Regular contracts or one-off cleans.",
  },
  "deep-cleaning": {
    title: "Deep Cleaning Services in London — £22/hr",
    description: "A top-to-bottom deep clean in London: everything in a general clean plus limescale, grout, tiles, shower screens, skirting boards and hard-to-reach spots. £22/hr. Book online.",
  },
  "move-in-move-out-cleaning": {
    title: "End of Tenancy & Move-Out Cleaning in London",
    description: "Move-in, move-out and end of tenancy cleaning in London: a deep clean plus full kitchen and appliances, ready for inspection or new tenants. Free quote on WhatsApp.",
  },
  "special-event-cleaning": {
    title: "Party & Event Cleaning in London — Before & After",
    description: "Party and event cleaning in London: we get your home or venue guest-ready, then clear up afterwards — dishes, glassware, floors and rubbish. Book online.",
  },
  "airbnb-cleaning": {
    title: "Airbnb Cleaning in London — Fixed Prices from £39",
    description: "Airbnb and short-let turnover cleaning in London from £39, fixed by property size: every room cleaned, kitchen and bathroom refreshed, beds made with your linen. Book online.",
  },
  plumbing: {
    title: "Plumbing Help in London — Leaks, Blockages & Taps",
    description: "Plumbing help in London for leaks, blockages, taps and fittings. Message Ginnara on WhatsApp with the details for a free quote.",
  },
  "house-moving": {
    title: "House Moving Help in London — Free Quote",
    description: "Help moving house or flat in London. Tell us how much you're moving and where, and get a free quote from Ginnara on WhatsApp.",
  },
};
