import { NextResponse, type NextRequest } from "next/server";
import { unsubscribe } from "@/lib/email/unsubscribe";

/** One-click unsubscribe from an email app's own button (RFC 8058). */
export async function POST(request: NextRequest) {
  const q = request.nextUrl.searchParams;
  try {
    const ok = await unsubscribe(q.get("c") ?? "", q.get("t") ?? "");
    return ok ? new Response("Unsubscribed", { status: 200 }) : new Response("Invalid link", { status: 400 });
  } catch {
    return new Response("Please try again later", { status: 500 });
  }
}

/** Someone opened the link in a browser: show the confirm page instead (a GET must never unsubscribe — link scanners open links too). */
export function GET(request: NextRequest) {
  const url = request.nextUrl.clone();
  url.pathname = "/unsubscribe";
  return NextResponse.redirect(url);
}
