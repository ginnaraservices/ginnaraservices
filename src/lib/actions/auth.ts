"use server";

import { brand, emailProApplication, siteUrl } from "@/lib/email/notify";
import { sendEmail } from "@/lib/email/send";
import { confirmEmail, passwordReset } from "@/lib/email/templates";
import { deletePerson, hasProfile, unknownPassword } from "@/lib/people-server";
import { z } from "zod";
import { clientIp, HOUR, isBot, withinLimit } from "@/lib/spam";
import type { AdminRole, AdminUser, Customer, Pro } from "@/types";
import { currentUser, supabaseAdmin, STAFF_ROLES } from "@/lib/supabase/server";
import { AVATARS } from "@/data/images";
import { uid } from "@/lib/utils";
import { phoneField } from "@/lib/validation";

type Ok = { ok: true };
type Fail = { ok: false; error: string };
const fail = (error: string): Fail => ({ ok: false, error });

const password = z.string().min(8, "Use at least 8 characters").max(72).regex(/[A-Za-z]/, "Include a letter").regex(/\d/, "Include a number");
const email = z.string().trim().toLowerCase().email("Enter a valid email");

async function notify(type: "customer" | "pro", title: string, body: string) {
  const id = uid("ntf");
  await supabaseAdmin().from("notifications").insert({ id, data: { id, type, title, body, createdAt: new Date().toISOString(), read: false, section: type === "pro" ? "pros" : "customers" } });
}

async function createAuthUser(mail: string, pw: string, accountType: "customer" | "pro") {
  const { data, error } = await supabaseAdmin().auth.admin.createUser({ email: mail, password: pw, email_confirm: true, user_metadata: { account_type: accountType } });
  if (error || !data.user) {
    const msg = error?.message ?? "";
    if (/already|registered|exists/i.test(msg)) return { error: "An account with this email already exists. Try logging in." };
    return { error: msg || "We couldn't create your account. Please try again." };
  }
  return { id: data.user.id };
}

/* ---------------------------------------------------------------- customers */

const customerInput = z.object({
  title: z.enum(["Ms/Mrs", "Mr"]).optional(),
  firstName: z.string().trim().min(1).max(60),
  lastName: z.string().trim().min(1).max(60),
  phone: z.string().trim().min(6).max(30),
  marketing: z.boolean().optional(),
  address: z.object({ street: z.string().max(120), city: z.string().max(80), postcode: z.string().max(10), unit: z.string().max(80) }).optional(),
});

/**
 * Sign-up, step 1: email a code to prove the address is theirs. Nothing the visitor typed is saved yet, and the
 * login can't be used until the code is entered, so nobody can register with someone else's email.
 */
export async function startSignupAction(input: string, website?: string): Promise<Ok | Fail> {
  const parsed = email.safeParse(input);
  if (!parsed.success) return fail("Enter a valid email address.");
  if (isBot(website)) return fail("We couldn't create your account. Please try again.");
  const mail = parsed.data;
  if (!(await withinLimit(`signup:ip:${await clientIp()}`, 10, HOUR)) || !(await withinLimit(`signup:email:${mail}`, 5, HOUR))) return fail("Too many sign-ups. Please try again in an hour.");
  const db = supabaseAdmin();
  const created = await db.auth.admin.createUser({ email: mail, password: unknownPassword(), email_confirm: false, user_metadata: { account_type: "customer" } });
  if (created.error && !/already|registered|exists/i.test(created.error.message)) return fail("We couldn't create your account. Please try again.");
  const { data, error } = await db.auth.admin.generateLink({ type: "magiclink", email: mail });
  if (error || !data.user || !data.properties?.email_otp) return fail("We couldn't create your account. Please try again.");
  const { data: profile } = await db.from("profiles").select("role").eq("id", data.user.id).maybeSingle();
  if ((profile && profile.role !== "customer") || (await hasProfile(data.user.id))) return fail("An account with this email already exists.");
  const sent = await sendEmail(confirmEmail(mail, data.properties.email_otp, await brand()));
  return sent === "sent" ? { ok: true } : fail("We couldn't send your code. Check the email address and try again.");
}

/** Sign-up, step 2: the code was right (they're signed in), so save their profile. */
export async function finishSignupAction(input: z.input<typeof customerInput>): Promise<Ok | Fail> {
  const user = await currentUser();
  if (!user || user.role !== "customer") return fail("Please enter your code again.");
  const parsed = customerInput.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "Please check your details.");
  const v = parsed.data;
  const customer: Omit<Customer, "password"> = {
    id: user.id,
    title: v.title,
    firstName: v.firstName,
    lastName: v.lastName,
    name: `${v.firstName} ${v.lastName}`,
    email: user.email.toLowerCase(),
    phone: v.phone,
    addresses: v.address ? [{ ...v.address, id: uid("adr"), label: "Home" }] : [],
    createdAt: new Date().toISOString(),
    marketing: !!v.marketing,
    smsReminders: true,
    status: "active",
  };
  const { error } = await supabaseAdmin().from("customers").insert({ id: user.id, data: customer });
  if (error?.code === "23505") return { ok: true }; // double click: already saved
  if (error) return fail("We couldn't save your details. Please try again.");
  await notify("customer", "New customer account", `${customer.name} (${customer.email}) created an account.`);
  return { ok: true };
}

/** Google doesn't share phone numbers, so new Google customers add theirs once */
export async function saveMyPhoneAction(input: string): Promise<Ok | Fail> {
  const user = await currentUser();
  if (!user || user.role !== "customer") return fail("Please sign in again.");
  const phone = phoneField.safeParse(input);
  if (!phone.success) return fail(phone.error.issues[0].message);
  const db = supabaseAdmin();
  const { data } = await db.from("customers").select("data").eq("id", user.id).maybeSingle();
  if (!data) return fail("We couldn't find your profile. Please sign in again.");
  const { error } = await db.from("customers").update({ data: { ...(data.data as Customer), phone: phone.data } }).eq("id", user.id);
  return error ? fail("We couldn't save your number. Please try again.") : { ok: true };
}

/** A customer permanently deletes their own account (login + profile). Past bookings are kept for records. */
export async function deleteMyAccountAction(): Promise<Ok | Fail> {
  const user = await currentUser();
  if (!user || user.role !== "customer") return fail("Please sign in again.");
  const problem = await deletePerson("customer", user.id);
  return problem ? fail(problem) : { ok: true };
}

/* ---------------------------------------------------------------- cleaners */

const proInput = z.object({
  name: z.string().trim().min(2).max(80),
  email,
  phone: z.string().trim().min(6).max(30),
  postcode: z.string().trim().min(5).max(10),
  services: z.array(z.string()).min(1).max(20),
  experience: z.string().max(60),
  qualifications: z.string().max(1000),
  availability: z.array(z.string()).max(7),
  bio: z.string().max(1000),
  password,
  avatar: z.string().max(1_500_000).optional(),
  website: z.string().optional(), // honeypot
});

/** Cleaner application: creates their login and a "pending" profile for the admin to approve. */
export async function registerProAction(input: z.input<typeof proInput>): Promise<Ok | Fail> {
  const parsed = proInput.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "Please check your details.");
  const v = parsed.data;
  if (isBot(v.website)) return fail("We couldn't save your application. Please try again.");
  if (!(await withinLimit(`apply:ip:${await clientIp()}`, 3, HOUR))) return fail("Too many applications from this connection. Please try again in an hour.");
  const created = await createAuthUser(v.email, v.password, "pro");
  if ("error" in created) return fail(created.error!);
  const avatar = v.avatar && (v.avatar.startsWith("data:image/") || v.avatar.startsWith("https://")) ? v.avatar : AVATARS[Math.floor(Math.random() * AVATARS.length)];
  const pro: Omit<Pro, "password"> = {
    id: created.id,
    name: v.name,
    email: v.email,
    phone: v.phone,
    postcode: v.postcode.toUpperCase(),
    services: v.services,
    experience: v.experience,
    qualifications: v.qualifications,
    availability: v.availability,
    blockedDates: [],
    avatar,
    bio: v.bio,
    rating: 0,
    jobs: 0,
    status: "pending",
    createdAt: new Date().toISOString(),
  };
  const { error } = await supabaseAdmin().from("pros").insert({ id: created.id, data: pro });
  if (error) {
    await supabaseAdmin().auth.admin.deleteUser(created.id);
    return fail("We couldn't save your application. Please try again.");
  }
  await notify("pro", "New cleaner application", `${pro.name} applied to join (postcode ${pro.postcode}).`);
  emailProApplication(pro);
  return { ok: true };
}

/* ---------------------------------------------------------------- admin team */

/** Called after an admin signs in: checks the account is active staff and records the login time. */
export async function adminLoginCheckAction(): Promise<{ ok: true; name: string } | Fail> {
  const user = await currentUser();
  if (!user || !STAFF_ROLES.includes(user.role)) return fail("This account doesn't have admin access.");
  const db = supabaseAdmin();
  const { data } = await db.from("admins").select("data").eq("id", user.id).maybeSingle();
  const admin = data?.data as AdminUser | undefined;
  if (!admin || !admin.active) return fail("This admin account has been deactivated.");
  await db.from("admins").update({ data: { ...admin, lastLoginAt: new Date().toISOString() } }).eq("id", user.id);
  return { ok: true, name: admin.name };
}

async function requireOwner() {
  const user = await currentUser();
  return user?.role === "owner" ? user : null;
}

const adminInput = z.object({
  name: z.string().trim().min(2).max(80),
  email,
  role: z.enum(["owner", "manager", "staff"]),
  password: password.optional(),
});

/** Owner adds a team member with their own login. */
export async function createAdminAction(input: z.input<typeof adminInput>): Promise<{ ok: true; admin: AdminUser } | Fail> {
  if (!(await requireOwner())) return fail("Only the owner can add admin users.");
  const parsed = adminInput.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "Please check the details.");
  const v = parsed.data;
  if (!v.password) return fail("Set a starting password.");
  const db = supabaseAdmin();
  const { data, error } = await db.auth.admin.createUser({ email: v.email, password: v.password, email_confirm: true, user_metadata: { account_type: "customer" } });
  if (error || !data.user) return fail(/already|registered|exists/i.test(error?.message ?? "") ? "That email already has an account." : error?.message ?? "Couldn't create the user.");
  await db.from("profiles").upsert({ id: data.user.id, role: v.role });
  const admin = { id: data.user.id, name: v.name, email: v.email, role: v.role as AdminRole, active: true, createdAt: new Date().toISOString() } as AdminUser;
  await db.from("admins").insert({ id: admin.id, data: admin });
  return { ok: true, admin };
}

/** Owner edits a team member: name, role, active, and optionally a new password. */
export async function updateAdminAction(id: string, changes: { name?: string; role?: AdminRole; active?: boolean; password?: string }): Promise<{ ok: true; admin: AdminUser } | Fail> {
  const owner = await requireOwner();
  if (!owner) return fail("Only the owner can change admin users.");
  const db = supabaseAdmin();
  const { data } = await db.from("admins").select("data").eq("id", id).maybeSingle();
  const current = data?.data as AdminUser | undefined;
  if (!current) return fail("Admin user not found.");
  if (id === owner.id && (changes.role && changes.role !== "owner" || changes.active === false)) return fail("You can't remove your own owner access.");
  if (changes.password) {
    const pw = password.safeParse(changes.password);
    if (!pw.success) return fail(pw.error.issues[0]?.message ?? "Weak password");
    const { error } = await db.auth.admin.updateUserById(id, { password: changes.password });
    if (error) return fail(error.message);
  }
  const admin = { ...current, ...(changes.name ? { name: changes.name.trim() } : {}), ...(changes.role ? { role: changes.role } : {}), ...(changes.active !== undefined ? { active: changes.active } : {}) } as AdminUser;
  await db.from("admins").update({ data: admin }).eq("id", id);
  // A deactivated admin loses admin access; re-activating restores their role
  await db.from("profiles").update({ role: admin.active ? admin.role : "customer" }).eq("id", id);
  return { ok: true, admin };
}

/** Owner removes a team member's admin access and login. */
export async function deleteAdminAction(id: string): Promise<Ok | Fail> {
  const owner = await requireOwner();
  if (!owner) return fail("Only the owner can remove admin users.");
  if (id === owner.id) return fail("You can't delete your own account.");
  const db = supabaseAdmin();
  await db.from("admins").delete().eq("id", id);
  const { error } = await db.auth.admin.deleteUser(id);
  return error ? fail(error.message) : { ok: true };
}

/* ---------------------------------------------------------------- password reset */

/**
 * "Forgot password": emails a branded reset link through Resend. The link carries a one-time token
 * (valid 1 hour) and works in any browser. The answer is always the same, so nobody can find out
 * which emails have accounts. Max 5 requests per hour per connection and 3 per email.
 */
export async function requestPasswordResetAction(input: string, website?: string): Promise<Ok | Fail> {
  const parsed = email.safeParse(input);
  if (!parsed.success) return fail("Enter a valid email address.");
  if (isBot(website)) return { ok: true };
  const mail = parsed.data;
  if (!(await withinLimit(`reset:ip:${await clientIp()}`, 5, HOUR)) || !(await withinLimit(`reset:email:${mail}`, 3, HOUR))) return fail("Too many reset requests. Please try again in an hour.");
  const db = supabaseAdmin();
  const { data, error } = await db.auth.admin.generateLink({ type: "recovery", email: mail });
  const token = data?.properties?.hashed_token;
  if (error || !token || !data.user) return { ok: true }; // no account — same answer
  const id = data.user.id;
  const [c, p, a] = await Promise.all([
    db.from("customers").select("data").eq("id", id).maybeSingle(),
    db.from("pros").select("data").eq("id", id).maybeSingle(),
    db.from("admins").select("data").eq("id", id).maybeSingle(),
  ]);
  const name = ((c.data?.data ?? p.data?.data ?? a.data?.data) as { name?: string } | undefined)?.name;
  const link = `${siteUrl()}/forgot-password?token_hash=${encodeURIComponent(token)}&type=recovery`;
  const res = await sendEmail(passwordReset(mail, name, link, await brand()));
  if (res === "failed" || res === "skipped") return fail("We couldn't send the email right now. Please try again in a few minutes.");
  return { ok: true };
}
