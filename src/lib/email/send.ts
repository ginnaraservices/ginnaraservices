import "server-only";
import { createHash } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { EmailKind } from "./kinds";

export type Email = {
  /** One key per real-world event, e.g. "cancelled:GN-ABC123" — the same email is never sent twice */
  key: string;
  kind: EmailKind;
  to: string;
  subject: string;
  html: string;
  text: string;
  bookingRef?: string;
  /** Extra email headers, e.g. List-Unsubscribe on marketing emails */
  headers?: Record<string, string>;
};

export type SendResult = "sent" | "duplicate" | "disabled" | "skipped" | "failed";

export const emailConfigured = () => !!process.env.RESEND_API_KEY && !!process.env.EMAIL_FROM;
export const adminInbox = () => process.env.EMAIL_ADMIN || process.env.EMAIL_REPLY_TO || "";

const SETTINGS_ID = "email_settings";
/** Needed to sign in, so the admin can't switch these off */
const ALWAYS_ON: EmailKind[] = ["password_reset", "confirm_email", "applicant_code", "account_invite", "test"];

/** Email types the admin switched off (password reset and tests can't be switched off) */
export async function disabledKinds(): Promise<string[]> {
  const { data } = await supabaseAdmin().from("site_config").select("data").eq("id", SETTINGS_ID).maybeSingle();
  return ((data?.data as { disabled?: string[] } | undefined)?.disabled ?? []).filter((k) => typeof k === "string");
}

export async function setDisabledKinds(disabled: string[]) {
  const { error } = await supabaseAdmin().from("site_config").upsert({ id: SETTINGS_ID, data: { disabled } });
  if (error) throw new Error(error.message);
}

/**
 * Send one email through Resend. Never throws — an email problem must never break a booking.
 * Each email has a unique key: a retried or double-clicked action can't send it twice
 * (checked in our email log AND with Resend's Idempotency-Key). A failed email can be retried.
 */
export async function sendEmail(e: Email): Promise<SendResult> {
  try {
    if (!emailConfigured() || !e.to || !e.to.includes("@")) return "skipped";
    if (!ALWAYS_ON.includes(e.kind) && (await disabledKinds()).includes(e.kind)) return "disabled";
    const db = supabaseAdmin();
    // Reserved test domains can never receive mail — log them but don't send (protects the domain's reputation)
    if (/@(example\.(com|org|net)|[^@]+\.(test|invalid|example|localhost))$/i.test(e.to)) {
      await db.from("email_log").insert({ key: e.key, kind: e.kind, to_email: e.to, subject: e.subject, booking_ref: e.bookingRef ?? null, status: "skipped", error: "Test address — not sent" });
      return "skipped";
    }
    const row = { key: e.key, kind: e.kind, to_email: e.to, subject: e.subject, booking_ref: e.bookingRef ?? null, status: "sending" };
    const ins = await db.from("email_log").insert(row);
    if (ins.error) {
      if (ins.error.code !== "23505") console.warn("[email] log unavailable:", ins.error.message);
      else {
        // Already sent (or being sent) — only a failed one may be tried again
        const { data: retry } = await db.from("email_log").update({ status: "sending", error: null, updated_at: new Date().toISOString() }).eq("key", e.key).eq("status", "failed").select("id");
        if (!retry?.length) return "duplicate";
      }
    }
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json", "Idempotency-Key": createHash("sha256").update(e.key).digest("hex") },
      body: JSON.stringify({ from: process.env.EMAIL_FROM, to: [e.to], reply_to: process.env.EMAIL_REPLY_TO || undefined, subject: e.subject, html: e.html, text: e.text, headers: e.headers }),
    });
    const body = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
    if (!res.ok) {
      await db.from("email_log").update({ status: "failed", error: (body.message ?? `HTTP ${res.status}`).slice(0, 500), updated_at: new Date().toISOString() }).eq("key", e.key);
      console.warn("[email] failed:", e.kind, body.message ?? res.status);
      return "failed";
    }
    await db.from("email_log").update({ status: "sent", provider_id: body.id ?? null, updated_at: new Date().toISOString() }).eq("key", e.key);
    return "sent";
  } catch (err) {
    console.warn("[email] error:", err instanceof Error ? err.message : err);
    try {
      await supabaseAdmin().from("email_log").update({ status: "failed", error: String(err instanceof Error ? err.message : err).slice(0, 500) }).eq("key", e.key);
    } catch {
      /* ignore */
    }
    return "failed";
  }
}
