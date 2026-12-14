import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";
import { ContactPage } from "@/components/pages/ContentPages";

export const metadata: Metadata = pageMeta({ title: "Contact Ginnara Cleaning Service", description: "Contact Ginnara Cleaning Service in London by phone, WhatsApp or email. Questions about prices, bookings or a quote — open Mon–Sat, 8am–8pm.", path: "/contact" });

export default function Page() {
  return <ContactPage />;
}
