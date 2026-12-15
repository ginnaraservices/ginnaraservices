import Image from "next/image";
import Link from "next/link";
import { cn } from "@/lib/utils";

/** Official Ginnara Services logo (transparent WebP, 1561×684) */
export const LOGO_SRC = "/ginnara-services-logo.webp";
/** Same logo with white lettering, for dark backgrounds */
export const LOGO_LIGHT_SRC = "/ginnara-services-logo-light.webp";

export function LogoMark({ className, priority, onDark }: { className?: string; priority?: boolean; onDark?: boolean }) {
  return <Image src={onDark ? LOGO_LIGHT_SRC : LOGO_SRC} alt="Ginnara Cleaning Service London" width={1561} height={684} priority={priority} className={cn("h-12 w-auto", className)} />;
}

/** `light`: on a dark background, use the white-lettering logo */
export function Logo({ className, imgClassName, light, href = "/" }: { className?: string; imgClassName?: string; light?: boolean; href?: string }) {
  return (
    <Link href={href} aria-label="Ginnara Cleaning Service — home" className={cn("inline-flex shrink-0 items-center", className)}>
      <LogoMark priority onDark={light} className={cn("h-14 w-auto lg:h-[68px]", imgClassName)} />
    </Link>
  );
}
