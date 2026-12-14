import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";
import { AboutPage } from "@/components/pages/ContentPages";

export const metadata: Metadata = pageMeta({ title: "About Ginnara Cleaning Service", description: "Who we are and how Ginnara Cleaning Service works: a London cleaning company matching homes and offices with trusted local cleaners you can book online.", path: "/about" });

export default function Page() {
  return <AboutPage />;
}
