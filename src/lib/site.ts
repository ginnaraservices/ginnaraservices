/** The live website address, used for the sitemap, robots.txt and share previews. */
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || "https://www.ginnaraservices.co.uk").replace(/\/+$/, "");

/** The old Vercel address of the live site: visitors there are sent to SITE_URL so Google only lists one copy. */
export const OLD_HOSTS = ["ginnaraservices.vercel.app"];
