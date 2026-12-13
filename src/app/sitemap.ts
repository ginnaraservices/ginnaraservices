import type { MetadataRoute } from "next";
import { CITIES } from "@/data/mock-cities";
import { SEED_SERVICES } from "@/data/mock-services";
import { serviceHref } from "@/lib/routes";
import { SITE_URL } from "@/lib/site";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { Location, Service } from "@/types";

// Rebuilt at most once an hour, so services and areas switched on in the admin panel show up by themselves
export const revalidate = 3600;

const PAGES: [path: string, priority: number, freq: "daily" | "weekly" | "monthly" | "yearly"][] = [
  ["/", 1, "weekly"],
  ["/domestic-cleaning", 0.9, "weekly"],
  ["/how-it-works", 0.7, "monthly"],
  ["/reviews", 0.7, "weekly"],
  ["/about", 0.6, "monthly"],
  ["/faq", 0.6, "monthly"],
  ["/help", 0.5, "monthly"],
  ["/contact", 0.5, "yearly"],
  ["/become-a-pro", 0.5, "monthly"],
  ["/blog", 0.4, "weekly"],
  ["/terms", 0.2, "yearly"],
  ["/privacy", 0.2, "yearly"],
  ["/cookies", 0.2, "yearly"],
];

/** Rows the admin can switch on and off. Falls back to "all on" if the database can't be read, so the sitemap never breaks. */
async function liveRows<T extends { slug: string; active: boolean }>(table: string): Promise<T[] | null> {
  try {
    const { data, error } = await supabaseAdmin().from(table).select("data");
    if (error) return null;
    return (data ?? []).map((r) => r.data as T);
  } catch {
    return null;
  }
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const now = new Date();
  const [services, locations] = await Promise.all([liveRows<Service>("services"), liveRows<Location>("locations")]);
  const on = (rows: { slug: string; active: boolean }[] | null, slug: string) => (rows ? rows.some((r) => r.slug === slug && r.active) : true);

  const entries: MetadataRoute.Sitemap = PAGES.map(([path, priority, changeFrequency]) => ({ url: `${SITE_URL}${path === "/" ? "" : path}`, lastModified: now, changeFrequency, priority }));
  for (const s of SEED_SERVICES) {
    if (on(services, s.slug)) entries.push({ url: `${SITE_URL}${serviceHref(s.slug)}`, lastModified: now, changeFrequency: "monthly", priority: s.kind === "cleaning" ? 0.8 : 0.5 });
  }
  // Only areas you clean in today: "coming soon" cities stay out until switched on in Admin → Locations
  for (const c of CITIES) {
    if (locations && on(locations, c.slug)) entries.push({ url: `${SITE_URL}/cleaning/${c.slug}`, lastModified: now, changeFrequency: "monthly", priority: 0.7 });
  }
  return entries;
}
