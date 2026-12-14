import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";
import { DomesticCleaningHub } from "@/components/services/DomesticCleaningHub";

export const metadata: Metadata = pageMeta({ title: "Domestic Cleaning Services in London — Prices & Booking", description: "Domestic cleaning in London: regular cleaning £17.50/hr, one-off £20/hr, deep cleaning £22/hr and Airbnb cleaning from £39. See your price and book online.", path: "/domestic-cleaning" });

export default function DomesticCleaningPage() {
  return <DomesticCleaningHub />;
}
