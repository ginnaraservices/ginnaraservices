import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";
import { ReviewsPage } from "@/components/pages/ContentPages";

export const metadata: Metadata = pageMeta({ title: "Customer reviews", description: "Read reviews from Ginnara Cleaning Service customers in London.", path: "/reviews" });

export default function Page() {
  return <ReviewsPage />;
}
