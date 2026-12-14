import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";
import { BecomeAPro } from "@/components/pro/BecomeAPro";

export const metadata: Metadata = pageMeta({ title: "Cleaning jobs in London — become a Ginnara pro", description: "Join Ginnara as a self-employed cleaner in London. Choose your hours, keep 80% of every booking and get paid weekly. Apply online in about five minutes.", path: "/become-a-pro" });

export default function BecomeAProPage() {
  return <BecomeAPro />;
}
