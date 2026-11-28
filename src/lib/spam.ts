import "server-only";
import { headers } from "next/headers";
import { supabaseAdmin } from "@/lib/supabase/server";

/** Visitor's IP address (Vercel/proxies put it in x-forwarded-for). */
export async function clientIp() {
  const h = await headers();
  return (h.get("x-forwarded-for")?.split(",")[0] ?? h.get("x-real-ip") ?? "unknown").trim();
}

/**
 * Counts one attempt and returns false once `max` attempts have been made within `windowSeconds`.
 * If the database function isn't installed yet it lets the request through (and logs a warning),
 * so the site keeps working before the 0003 migration is run.
 */
export async function withinLimit(key: string, max: number, windowSeconds: number) {
  const { data, error } = await supabaseAdmin().rpc("rate_limit_hit", { p_key: key, p_max: max, p_window_seconds: windowSeconds });
  if (error) {
    console.warn("[rate-limit] not enforced:", error.message);
    return true;
  }
  return data === true;
}

/** Hidden "website" field: real people never fill it in, simple bots do. */
export const isBot = (honeypot?: string | null) => !!honeypot && honeypot.trim().length > 0;

export const HOUR = 3600;
