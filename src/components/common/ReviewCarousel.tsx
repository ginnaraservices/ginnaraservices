import type { Review } from "@/types";
import { MobileCarousel } from "@/components/common/MobileCarousel";
import { ReviewCard } from "@/components/services/Cards";

export function ReviewCarousel({ reviews, gridClassName = "md:grid-cols-2 lg:grid-cols-3" }: { reviews: Review[]; gridClassName?: string }) {
  return (
    <MobileCarousel label="Customer reviews" gridClassName={gridClassName}>
      {reviews.map((r) => (
        <ReviewCard key={r.id} review={r} />
      ))}
    </MobileCarousel>
  );
}
