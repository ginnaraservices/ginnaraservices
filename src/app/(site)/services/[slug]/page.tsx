import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { SEED_SERVICES } from "@/data/mock-services";
import { OTHER_SERVICE_SLUGS } from "@/lib/routes";
import { ServicePageClient } from "@/components/services/ServicePage";
import { JsonLd } from "@/components/common/JsonLd";
import { breadcrumbSchema, serviceSchema } from "@/lib/schema";
import { pageMeta, SERVICE_SEO } from "@/lib/seo";

export function generateStaticParams() {
  return OTHER_SERVICE_SLUGS.map((slug) => ({ slug }));
}

export async function generateMetadata({ params }: PageProps<"/services/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const svc = SEED_SERVICES.find((s) => s.slug === slug);
  const seo = SERVICE_SEO[slug];
  if (!svc || !seo) return { title: "Home services" };
  return pageMeta({ title: seo.title, description: seo.description, path: `/services/${slug}` });
}

export default async function OtherServicePage({ params }: PageProps<"/services/[slug]">) {
  const { slug } = await params;
  if (!OTHER_SERVICE_SLUGS.includes(slug)) notFound();
  const svc = SEED_SERVICES.find((s) => s.slug === slug);
  return (
    <>
      {svc && <JsonLd data={serviceSchema(svc)} />}
      {svc && <JsonLd data={breadcrumbSchema([["Home", "/"], [svc.name, `/services/${slug}`]])} />}
      <ServicePageClient slug={slug} />
    </>
  );
}
