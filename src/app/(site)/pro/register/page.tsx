import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";
import { ProRegisterForm } from "@/components/pro/ProForms";

export const metadata: Metadata = pageMeta({ title: "Apply to clean with Ginnara", description: "Apply to join Ginnara as a self-employed cleaner in London. Takes about five minutes.", path: "/pro/register" });

export default function ProRegisterPage() {
  return <ProRegisterForm />;
}
