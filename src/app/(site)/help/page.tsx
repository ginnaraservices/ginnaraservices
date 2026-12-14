import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";
import { HelpPage } from "@/components/pages/ContentPages";

export const metadata: Metadata = pageMeta({ title: "Help centre", description: "Help with your Ginnara booking: changing or cancelling a clean, payments, refunds, your account and how to contact our London team.", path: "/help" });

export default function Page() {
  return <HelpPage />;
}
