import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { Customer } from "@/types";

/**
 * Unsubscribe links in offer emails. Each link is signed for one customer,
 * so nobody can switch off someone else's emails by guessing an id.
 */
function sign(customerId: string) {
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!secret) throw new Error("SUPABASE_SECRET_KEY is not set");
  return createHmac("sha256", secret).update(`unsubscribe:${customerId}`).digest("base64url");
}

const query = (customerId: string) => `c=${encodeURIComponent(customerId)}&t=${sign(customerId)}`;
/** The page a person opens from the link in the email (asks them to confirm) */
export const unsubscribeUrl = (site: string, customerId: string) => `${site}/unsubscribe?${query(customerId)}`;
/** For email apps' own "Unsubscribe" button (one-click POST, RFC 8058) */
export const oneClickUrl = (site: string, customerId: string) => `${site}/api/unsubscribe?${query(customerId)}`;

export function validToken(customerId: string, token: string) {
  if (!customerId || !token) return false;
  const a = Buffer.from(sign(customerId));
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Turns off "Offers and news" for this customer. Returns false if the link is wrong. */
export async function unsubscribe(customerId: string, token: string): Promise<boolean> {
  if (!validToken(customerId, token)) return false;
  const db = supabaseAdmin();
  const { data } = await db.from("customers").select("data").eq("id", customerId).maybeSingle();
  const customer = data?.data as Customer | undefined;
  if (!customer) return true; // account already gone: nothing left to email
  if (!customer.marketing) return true;
  const { error } = await db.from("customers").update({ data: { ...customer, marketing: false } }).eq("id", customerId);
  if (error) throw new Error(error.message);
  return true;
}
