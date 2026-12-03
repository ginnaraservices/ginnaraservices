import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import type { Customer } from "@/types";
import { safeNext } from "@/lib/safe-next";
import { supabaseAdmin, supabaseServer } from "@/lib/supabase/server";
import { uid } from "@/lib/utils";

/**
 * Google sends the customer back here. We swap the one-time code for a login, create their customer
 * profile the first time, and take them back to where they were. Customers only.
 */
export async function GET(request: NextRequest) {
  const url = request.nextUrl;
  const next = safeNext(url.searchParams.get("next"));
  const to = (path: string) => NextResponse.redirect(new URL(path, url.origin));
  const back = (error: string) => to(`/login?error=${error}&next=${encodeURIComponent(next)}`);

  const code = url.searchParams.get("code");
  if (!code) return back(url.searchParams.get("error") === "access_denied" ? "cancelled" : "google");

  const sb = await supabaseServer();
  const { data, error } = await sb.auth.exchangeCodeForSession(code);
  if (error || !data.user?.email) return back("google");
  const user = data.user;
  const db = supabaseAdmin();
  // "local": only this browser is signed out, never the person's other devices
  const reject = async (reason: string) => {
    await sb.auth.signOut({ scope: "local" });
    return back(reason);
  };

  const { data: profile } = await db.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (profile && profile.role !== "customer") return reject(profile.role === "pro" ? "partner" : "admin");

  const { data: row, error: readError } = await db.from("customers").select("data").eq("id", user.id).maybeSingle();
  if (readError) return reject("google");
  let customer = row?.data as Customer | undefined;
  if (customer?.status === "suspended") return reject("suspended");

  // First Google login on an account made with a password. Our sign-up form doesn't prove who owns an
  // email address, but Google does — so switch off the old password and sign out every other device.
  if (!user.app_metadata?.google_linked) {
    if (user.identities?.some((i) => i.provider === "email")) {
      const { error: pwError } = await sb.auth.updateUser({ password: `${randomBytes(32).toString("base64url")}aA1!` });
      if (pwError) return reject("google");
    }
    const { error: markError } = await db.auth.admin.updateUserById(user.id, { app_metadata: { google_linked: true } });
    if (markError) return reject("google");
  }

  if (!customer) {
    const full = String(user.user_metadata?.full_name ?? user.user_metadata?.name ?? "").trim().slice(0, 120) || user.email!.split("@")[0];
    const [firstName, ...rest] = full.split(/\s+/);
    const created: Omit<Customer, "password"> = {
      id: user.id,
      firstName,
      lastName: rest.join(" "),
      name: full,
      email: user.email!.toLowerCase(),
      phone: "",
      addresses: [],
      createdAt: new Date().toISOString(),
      marketing: false,
      smsReminders: true,
      status: "active",
    };
    const { error: insertError } = await db.from("customers").insert({ id: user.id, data: created });
    if (insertError && insertError.code !== "23505") return reject("google");
    customer = created as Customer;
    const id = uid("ntf");
    await db.from("notifications").insert({ id, data: { id, type: "customer", title: "New customer account", body: `${full} (${created.email}) signed up with Google.`, createdAt: created.createdAt, read: false, section: "customers" } });
  }

  // Google doesn't share phone numbers — ask once
  return to(customer.phone?.trim() ? next : `/welcome?next=${encodeURIComponent(next)}`);
}
