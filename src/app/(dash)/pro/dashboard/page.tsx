import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PARTNER_PANEL } from "@/lib/features";
import { ProDashboard } from "@/components/pro/ProDashboard";

export const metadata: Metadata = { title: "Pro dashboard" };

export default function ProDashboardPage() {
  if (!PARTNER_PANEL) redirect("/become-a-pro");
  return <ProDashboard />;
}
