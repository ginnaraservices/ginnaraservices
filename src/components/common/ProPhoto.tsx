import type { Pro } from "@/types";
import { AVATARS } from "@/data/images";
import { Photo } from "@/components/common/ui";
import { cn } from "@/lib/utils";

/** True when the cleaner has their own uploaded photo (not empty, not one of the old stock placeholder photos) */
export const hasOwnPhoto = (avatar?: string) => !!avatar && !AVATARS.includes(avatar);

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");

/** A cleaner's face, or their initials if they have no photo yet. Fills its (rounded, sized, relative) parent. */
export function ProPhoto({ pro, sizes, alt = "", className }: { pro: Pick<Pro, "name" | "avatar">; sizes: string; alt?: string; className?: string }) {
  if (hasOwnPhoto(pro.avatar)) return <Photo src={pro.avatar} alt={alt} fill sizes={sizes} />;
  return (
    <span aria-label={alt || undefined} className={cn("absolute inset-0 grid place-items-center bg-brand text-sm font-bold text-white", className)}>
      {initials(pro.name)}
    </span>
  );
}
