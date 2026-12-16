import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";
import { ProApplication } from "@/components/pro/ProApplication";

export const metadata: Metadata = pageMeta({ title: "Apply to clean with Ginnara", description: "Apply to join Ginnara as a self-employed cleaner in London: your details, your documents and a short professional assessment.", path: "/pro/register" });

export default function ProRegisterPage() {
  return <ProApplication />;
}
