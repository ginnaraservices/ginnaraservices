import type { Metadata } from "next";
import { CITIES, cityBySlug } from "@/data/mock-cities";
import { SEED_SERVICES } from "@/data/mock-services";
import { CityPage } from "@/components/services/CityPage";
import { ServicePageClient } from "@/components/services/ServicePage";
import { JsonLd } from "@/components/common/JsonLd";
import { breadcrumbSchema, serviceSchema } from "@/lib/schema";
import { pageMeta, SERVICE_SEO } from "@/lib/seo";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { Location } from "@/types";

// Area pages follow Admin → Locations: rechecked hourly so a newly opened city becomes indexable
export const revalidate = 3600;

export function generateStaticParams() {
  return [...SEED_SERVICES.filter((s) => s.kind === "cleaning").map((s) => ({ slug: s.slug })), ...CITIES.map((c) => ({ slug: c.slug }))];
}

/** Whether we clean in this city today (Admin → Locations). Unknown counts as open so a database hiccup never hides London. */
async function cityOpen(slug: string) {
  try {
    const { data } = await supabaseAdmin().from("locations").select("data");
    const loc = (data ?? []).map((r) => r.data as Location).find((l) => l.slug === slug);
    return loc ? loc.active : false;
  } catch {
    return true;
  }
}

export async function generateMetadata({ params }: PageProps<"/cleaning/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const city = cityBySlug(slug);
  if (city) {
    const open = await cityOpen(slug);
    return open
      ? pageMeta({ title: `Cleaners in ${city.name} — Home & Office Cleaning`, description: `Book trusted local cleaners in ${city.name}: regular and one-off home cleaning, deep cleaning, office and Airbnb cleaning. ${city.intro}`.slice(0, 300), path: `/cleaning/${slug}` })
      : // "Coming soon" pages stay out of Google until the city is switched on
        pageMeta({ title: `Ginnara is coming to ${city.name}`, description: city.intro, path: `/cleaning/${slug}`, noindex: true });
  }
  const svc = SEED_SERVICES.find((s) => s.slug === slug);
  const seo = SERVICE_SEO[slug];
  if (!svc || !seo) return { title: "Cleaning service" };
  return pageMeta({ title: seo.title, description: seo.description, path: `/cleaning/${slug}` });
}

export default async function CleaningSlugPage({ params }: PageProps<"/cleaning/[slug]">) {
  const { slug } = await params;
  const city = cityBySlug(slug);
  if (city) {
    return (
      <>
        <JsonLd data={breadcrumbSchema([["Home", "/"], ["Cleaning services", "/domestic-cleaning"], [`Cleaners in ${city.name}`, `/cleaning/${slug}`]])} />
        <CityPage city={city} />
      </>
    );
  }
  const svc = SEED_SERVICES.find((s) => s.slug === slug);
  return (
    <>
      {svc && <JsonLd data={serviceSchema(svc)} />}
      {svc && <JsonLd data={breadcrumbSchema([["Home", "/"], ["Cleaning services", "/domestic-cleaning"], [svc.name, `/cleaning/${slug}`]])} />}
      <ServicePageClient slug={slug} />
    </>
  );
}
