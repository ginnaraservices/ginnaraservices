import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { OLD_HOSTS, SITE_URL } from "@/lib/site";

/** Keeps the Supabase login session fresh on every page request (Next.js 16 "proxy", formerly middleware). */
export async function proxy(request: NextRequest) {
  // The old Vercel address shows the same site: send people (and Google) to the real domain instead.
  // API routes are left alone (the matcher skips /api/stripe; this skips the rest) so webhooks and cron jobs keep working.
  if (OLD_HOSTS.includes(request.nextUrl.hostname) && !request.nextUrl.pathname.startsWith("/api/")) {
    return NextResponse.redirect(new URL(request.nextUrl.pathname + request.nextUrl.search, SITE_URL), 308);
  }
  let response = NextResponse.next({ request });
  const supabase = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (list) => {
        list.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        list.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });
  await supabase.auth.getUser();
  return response;
}

export const config = {
  matcher: ["/((?!api/stripe|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|woff2?|txt|xml)$).*)"],
};
