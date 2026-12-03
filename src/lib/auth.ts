/**
 * Sign-in / sign-up for customers, cleaners and admins — Supabase Auth.
 * Passwords are handled by Supabase (never stored in our tables).
 */
import type { Customer, Pro } from "@/types";
import { supabaseBrowser } from "./supabase/client";
import { currentRole, isStaffRole, read, syncAuth } from "./storage";
import { adminLoginCheckAction, finishSignupAction, requestPasswordResetAction, startSignupAction } from "./actions/auth";

type Fail = { ok: false; error: string };
const norm = (e: string) => e.trim().toLowerCase();

async function signIn(email: string, password: string): Promise<string | null> {
  const { error } = await supabaseBrowser().auth.signInWithPassword({ email: norm(email), password });
  if (error) return /confirm/i.test(error.message) ? "Please confirm your email address first." : "Email or password is incorrect.";
  await syncAuth();
  return null;
}

async function signOutWith(error: string): Promise<Fail> {
  await supabaseBrowser().auth.signOut();
  await syncAuth();
  return { ok: false, error };
}

const wrongPortal = (role: string | null) =>
  role === "pro" ? "This is a cleaner account. Please use another email to book." : isStaffRole(role) ? "This is an admin account — please use the admin login." : "Please use the customer login for this account.";

export async function loginCustomer(email: string, password: string): Promise<{ ok: true; customer: Customer } | Fail> {
  const err = await signIn(email, password);
  if (err) return { ok: false, error: err };
  if (currentRole() !== "customer") return signOutWith(wrongPortal(currentRole()));
  const c = read("customers").find((x) => x.id === read("session").customerId);
  if (!c) return signOutWith("Your sign-up isn't finished. Please sign up again with this email.");
  if (c.status === "suspended") return signOutWith("This account has been suspended. Contact support.");
  return { ok: true, customer: c };
}

export type SignupDetails = Parameters<typeof finishSignupAction>[0];

/** Sign-up, step 1: emails a code */
export async function startSignup(email: string, website?: string) {
  const res = await startSignupAction(norm(email), website);
  return res.ok ? null : res.error;
}

/** Sign-up, step 2: check the code, set the password and save the profile. Safe to retry. */
export async function confirmSignup(email: string, code: string, password: string, details: SignupDetails): Promise<string | null> {
  const sb = supabaseBrowser();
  const { data } = await sb.auth.getUser();
  if (data.user?.email?.toLowerCase() !== norm(email)) {
    const { error } = await sb.auth.verifyOtp({ email: norm(email), token: code.replace(/\s/g, ""), type: "email" });
    if (error) return "That code is wrong or has expired. Check it, or ask for a new one.";
  }
  const pw = await sb.auth.updateUser({ password });
  if (pw.error && pw.error.code !== "same_password") return pw.error.message;
  const res = await finishSignupAction(details);
  if (!res.ok) return res.error;
  await syncAuth();
  return null;
}

/** Sends the browser to Google; /auth/callback finishes the sign-in. Returns a message only if it couldn't start. */
export async function signInWithGoogle(next: string) {
  const { error } = await supabaseBrowser().auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`, queryParams: { prompt: "select_account" } },
  });
  return error ? "Please try again, or use your email and password." : null;
}

/** Emails a branded password-reset link (sent by our server through Resend). */
export async function sendPasswordReset(email: string) {
  const res = await requestPasswordResetAction(norm(email));
  return res.ok ? null : res.error;
}

/** Finish a reset from our email link: the one-time token signs the visitor in (works in any browser). */
export async function verifyRecoveryToken(tokenHash: string) {
  const { error } = await supabaseBrowser().auth.verifyOtp({ token_hash: tokenHash, type: "recovery" });
  if (!error) await syncAuth();
  return error ? "This reset link has expired or was already used. Please request a new one." : null;
}

/** Finish a reset: the link's one-time code signs the visitor in so they can choose a new password. */
export async function exchangeRecoveryCode(code: string) {
  const { error } = await supabaseBrowser().auth.exchangeCodeForSession(code);
  return error ? "This reset link has expired or was opened in a different browser. Please request a new one." : null;
}

export async function updatePassword(password: string) {
  const { error } = await supabaseBrowser().auth.updateUser({ password });
  if (!error) await syncAuth();
  return error ? error.message : null;
}

/** Re-checks the current password before allowing a change. */
export async function verifyPassword(password: string) {
  const sb = supabaseBrowser();
  const { data } = await sb.auth.getUser();
  if (!data.user?.email) return false;
  const { error } = await sb.auth.signInWithPassword({ email: data.user.email, password });
  return !error;
}

export async function logout() {
  await supabaseBrowser().auth.signOut();
  await syncAuth();
}
export const logoutCustomer = logout;
export const logoutPro = logout;
export const logoutAdmin = logout;

export async function loginPro(email: string, password: string): Promise<{ ok: true; pro: Pro } | Fail> {
  const err = await signIn(email, password);
  if (err) return { ok: false, error: err };
  if (currentRole() !== "pro") return signOutWith(wrongPortal(currentRole()));
  const p = read("pros").find((x) => x.id === read("session").proId);
  if (!p) return signOutWith("We couldn't load your cleaner profile.");
  if (p.status === "rejected") return signOutWith("Your application was not approved. Contact us for more information.");
  return { ok: true, pro: p };
}

export async function loginAdmin(email: string, password: string): Promise<{ ok: true; name: string } | Fail> {
  const err = await signIn(email, password);
  if (err) return { ok: false, error: "Invalid admin email or password." };
  if (!isStaffRole(currentRole())) return signOutWith("This account doesn't have admin access.");
  const check = await adminLoginCheckAction();
  if (!check.ok) return signOutWith(check.error);
  await syncAuth();
  return { ok: true, name: check.name };
}
