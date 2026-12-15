import type { Review } from "@/types";

/** Made-up starter reviews ("rev-1"…). Always labelled as examples: showing them as real would be illegal in the UK. */
export const isExampleReview = (r: Pick<Review, "id">) => /^rev-\d+$/.test(r.id);

/** Reviews shown on the public website: published by the admin and from a real customer (sample reviews are never shown) */
export const isShownReview = (r: Pick<Review, "id" | "published">) => r.published && !isExampleReview(r);
