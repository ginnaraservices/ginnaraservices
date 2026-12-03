import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PARTNER_PANEL } from "@/lib/features";
import { ProLoginForm } from "@/components/pro/ProForms";

export const metadata: Metadata = { title: "Pro sign in" };

export default function ProLoginPage() {
  if (!PARTNER_PANEL) redirect("/become-a-pro");
  return <ProLoginForm />;
}
