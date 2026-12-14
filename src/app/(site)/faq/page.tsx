import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";
import { FaqPage } from "@/components/pages/ContentPages";

export const metadata: Metadata = pageMeta({ title: "Cleaning FAQs — prices, booking & cancellations", description: "Answers to common questions about Ginnara cleaning in London: prices, what is included, equipment, rescheduling, cancellations and payments.", path: "/faq" });

export default function Page() {
  return <FaqPage />;
}
