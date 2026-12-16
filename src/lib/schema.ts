import type { Service } from "@/types";
import { DEFAULT_SETTINGS } from "@/data/mock-settings";
import { serviceHref } from "@/lib/routes";
import { BUSINESS } from "@/lib/seo";

/**
 * Schema.org data built only from facts shown on the website: name, phone, email, London service area,
 * opening hours (footer) and prices (service pages). No address, ratings or reviews are claimed.
 */
const BUSINESS_ID = `${BUSINESS.url}/#business`;
const SITE_ID = `${BUSINESS.url}/#website`;

/** "Mon–Sat, 8am–8pm" → opening hours, only while the setting keeps that exact shape */
function openingHours() {
  const m = (DEFAULT_SETTINGS.openingHours ?? "").match(/^Mon–Sat, (\d{1,2})am–(\d{1,2})pm$/);
  if (!m) return undefined;
  const pad = (h: number) => `${String(h).padStart(2, "0")}:00`;
  return [{ "@type": "OpeningHoursSpecification", dayOfWeek: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"], opens: pad(Number(m[1])), closes: pad(Number(m[2]) + 12) }];
}

/** The business and the website, shown on every page */
export function siteSchema() {
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "LocalBusiness",
        "@id": BUSINESS_ID,
        name: BUSINESS.name,
        alternateName: "Ginnara Services",
        url: BUSINESS.url,
        logo: BUSINESS.logo,
        image: BUSINESS.logo,
        description: BUSINESS.description,
        telephone: BUSINESS.phone,
        email: BUSINESS.email,
        areaServed: { "@type": "City", name: BUSINESS.area },
        openingHoursSpecification: openingHours(),
        priceRange: "From £17.50 per hour",
      },
      { "@type": "WebSite", "@id": SITE_ID, url: BUSINESS.url, name: BUSINESS.name, alternateName: "Ginnara Services", publisher: { "@id": BUSINESS_ID }, inLanguage: "en-GB" },
    ],
  };
}

/** One service: what it is, what's included, the price shown on the page, who provides it and where */
export function serviceSchema(s: Service) {
  const url = `${BUSINESS.url}${serviceHref(s.slug)}`;
  const price =
    s.bookingMode === "quote"
      ? undefined
      : s.packages?.length
        ? { "@type": "Offer", priceCurrency: "GBP", price: Math.min(...s.packages.map((p) => p.price)), description: "Starting price, fixed by property size", url }
        : s.hourlyRate
          ? { "@type": "Offer", priceCurrency: "GBP", priceSpecification: { "@type": "UnitPriceSpecification", price: s.hourlyRate, priceCurrency: "GBP", unitCode: "HUR", unitText: "hour" }, url }
          : undefined;
  return {
    "@context": "https://schema.org",
    "@type": "Service",
    "@id": `${url}#service`,
    name: `${s.name} in London`,
    serviceType: s.name,
    description: s.description,
    url,
    provider: { "@id": BUSINESS_ID },
    areaServed: { "@type": "City", name: BUSINESS.area },
    ...(s.includes.length ? { hasOfferCatalog: { "@type": "OfferCatalog", name: `${s.name} includes`, itemListElement: s.includes.map((name) => ({ "@type": "Offer", itemOffered: { "@type": "Service", name } })) } } : {}),
    ...(price ? { offers: price } : {}),
  };
}

/** Breadcrumb trail, e.g. Home › Cleaning services › Deep Cleaning */
export function breadcrumbSchema(items: [name: string, path: string][]) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map(([name, path], i) => ({ "@type": "ListItem", position: i + 1, name, item: `${BUSINESS.url}${path === "/" ? "" : path}` })),
  };
}
