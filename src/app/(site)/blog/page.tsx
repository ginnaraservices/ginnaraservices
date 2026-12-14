import type { Metadata } from "next";
import { BlogIndex } from "@/components/pages/ContentPages";

import { pageMeta } from "@/lib/seo";

// Not indexed while the blog only holds sample posts — remove `noindex` once real articles are published
export const metadata: Metadata = pageMeta({ title: "The mag — cleaning tips & guides", description: "Cleaning tips, moving guides and home inspiration from Ginnara Cleaning Service in London.", path: "/blog", noindex: true });

export default function Page() {
  return <BlogIndex />;
}
