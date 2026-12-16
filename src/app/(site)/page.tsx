import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";
import { Hero, ReviewStrip } from "@/components/homepage/Hero";
import { CategoryTiles } from "@/components/homepage/ServiceShowcase";
import { AboutStrip, Testimonials } from "@/components/homepage/Community";
import { CtaBand, FaqSection, HowItWorks, LocationsSection, TrustSection, WhyUs } from "@/components/sections/InfoSections";

export const metadata: Metadata = pageMeta({
  title: "Cleaning Services in London | Ginnara Cleaning Service",
  absoluteTitle: true,
  description: "Ginnara Services — trusted cleaning services in London. Book home and office cleaners online from £17.50/hr: regular, deep, Airbnb and move-out cleaning.",
  path: "/",
});

export default function HomePage() {
  return (
    <>
      <Hero />
      <ReviewStrip />
      <CategoryTiles />
      <HowItWorks />
      <WhyUs />
      <Testimonials />
      <AboutStrip />
      <TrustSection />
      <FaqSection />
      <LocationsSection />
      <CtaBand />
    </>
  );
}
