import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";
import { HowItWorksPage } from "@/components/pages/ContentPages";

export const metadata: Metadata = pageMeta({ title: "How booking a cleaner works", description: "How to book a cleaner in London with Ginnara: tell us about your home, pick a time, pay securely, and your cleaner arrives. Reschedule or cancel online.", path: "/how-it-works" });

export default function Page() {
  return <HowItWorksPage />;
}
