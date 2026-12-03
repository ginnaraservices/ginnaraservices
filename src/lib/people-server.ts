import "server-only";
import { randomBytes } from "node:crypto";
import type { Booking } from "@/types";
import { supabaseAdmin } from "@/lib/supabase/server";
import { brand, siteUrl } from "@/lib/email/notify";
import { sendEmail } from "@/lib/email/send";
import { accountInvite } from "@/lib/email/templates";
import { isUpcoming } from "@/lib/policy";

export type PersonKind = "customer" | "pro";
export const tableOf = (kind: PersonKind) => (kind === "customer" ? "customers" : "pros");

/** A password nobody knows: the person sets their own afterwards */
export const unknownPassword = () => `${randomBytes(32).toString("base64url")}aA1!`;

const EXISTS = "An account with this email already exists.";

/** True if this login already belongs to a customer, partner or admin */
export async function hasProfile(id: string) {
  const db = supabaseAdmin();
  const found = await Promise.all(["customers", "pros", "admins"].map((t) => db.from(t).select("id").eq("id", id).maybeSingle()));
  const problem = found.find((r) => r.error);
  if (problem?.error) throw new Error(problem.error.message);
  return found.some((r) => r.data);
}

/**
 * Create the login for someone the admin is adding. A login left behind by an unfinished sign-up or an old
 * deletion is reused, with its old password switched off. Returns the link they use to set their password.
 */
export async function createLogin(email: string, kind: PersonKind): Promise<{ id: string; link: string; isNew: boolean } | { error: string }> {
  const db = supabaseAdmin();
  const created = await db.auth.admin.createUser({ email, password: unknownPassword(), email_confirm: false, user_metadata: { account_type: kind } });
  const isNew = !!created.data.user;
  if (!isNew && !/already|registered|exists/i.test(created.error?.message ?? "")) return { error: "We couldn't create the login. Please try again." };

  let link = await db.auth.admin.generateLink({ type: "recovery", email });
  const id = link.data.user?.id;
  if (link.error || !id) return { error: "We couldn't create the login. Please try again." };
  if (!isNew) {
    const { data: profile } = await db.from("profiles").select("role").eq("id", id).maybeSingle();
    if ((profile && profile.role !== "customer" && profile.role !== "pro") || (await hasProfile(id))) return { error: EXISTS };
    const reset = await db.auth.admin.updateUserById(id, { password: unknownPassword() });
    link = await db.auth.admin.generateLink({ type: "recovery", email });
    if (reset.error || link.error) return { error: "We couldn't create the login. Please try again." };
  }
  const { error } = await db.from("profiles").upsert({ id, role: kind });
  if (error) {
    if (isNew) await db.auth.admin.deleteUser(id);
    return { error: "We couldn't create the login. Please try again." };
  }
  return { id, isNew, link: `${siteUrl()}/forgot-password?token_hash=${encodeURIComponent(link.data.properties!.hashed_token)}&type=recovery` };
}

/** Emails the "set your password" link. Returns false if it couldn't be sent. */
export async function sendInvite(email: string, name: string, link: string, kind: PersonKind) {
  return (await sendEmail(accountInvite(email, name, link, kind, await brand()))) === "sent";
}

/** Why this person can't be deleted yet, or null if they can */
export async function deletionBlocker(kind: PersonKind, id: string): Promise<string | null> {
  const db = supabaseAdmin();
  const { data, error } = await db.from("bookings").select("data").eq(kind === "customer" ? "customer_id" : "pro_id", id).in("status", ["pending", "confirmed"]);
  if (error) throw new Error(error.message);
  const upcoming = (data ?? []).filter((r) => isUpcoming(r.data as Booking)).length;
  if (upcoming) return `${upcoming} upcoming cleaning${upcoming > 1 ? "s" : ""} must be ${kind === "customer" ? "cancelled" : "given to another partner"} first.`;
  if (kind === "customer") {
    const { data: plans, error: planError } = await db.from("booking_series").select("id").eq("customer_id", id).eq("active", true).limit(1);
    if (planError) throw new Error(planError.message);
    if (plans?.length) return "The regular cleaning plan must be cancelled first.";
  }
  return null;
}

/** Delete someone's login and their profile. Past bookings are kept. */
export async function deletePerson(kind: PersonKind, id: string): Promise<string | null> {
  const db = supabaseAdmin();
  const blocker = await deletionBlocker(kind, id);
  if (blocker) return blocker;
  // Profiles added before real logins existed have a made-up id and no login to delete
  if (/^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)) {
    const { data: profile } = await db.from("profiles").select("role").eq("id", id).maybeSingle();
    if (profile && profile.role !== kind) return "This login is used for something else, so it can't be deleted here.";
    const { error } = await db.auth.admin.deleteUser(id);
    if (error && error.status !== 404) return "We couldn't delete the login. Please try again.";
  }
  const { error } = await db.from(tableOf(kind)).delete().eq("id", id);
  return error ? "The login was deleted, but not the profile. Please try again." : null;
}
