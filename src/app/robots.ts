import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/site";

/** Lets search engines read the public pages and keeps them out of private ones (admin, accounts, booking steps). */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/admin", "/account", "/booking", "/pro/dashboard", "/pro/login", "/login", "/register", "/forgot-password", "/welcome", "/unsubscribe", "/api/"],
    },
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
