import "server-only";
import { after } from "next/server";
import type { Customer, Booking, BookingSeries, Pro, SiteSettings } from "@/types";
import { supabaseAdmin } from "@/lib/supabase/server";
import { DEFAULT_SETTINGS } from "@/data/mock-settings";
import { addDays, toISODate } from "@/lib/utils";
import { adminInbox, sendEmail, type Email, type SendResult } from "./send";
import * as T from "./templates";

/** Public address used in email links — always from config, never from the request (prevents link spoofing) */
export const siteUrl = () => (process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000").replace(/\/+$/, "");

export async function brand(): Promise<T.Brand> {
  const { data } = await supabaseAdmin().from("site_config").select("data").eq("id", "settings").maybeSingle();
  const s = { ...DEFAULT_SETTINGS, ...((data?.data as Partial<SiteSettings>) ?? {}) };
  return { phone: s.supportPhone, whatsapp: s.whatsappNumber ?? s.supportPhone, site: siteUrl() };
}

/** Run after the response has been sent, so the customer never waits for an email (falls back to "now" outside a request) */
export function later(job: () => Promise<unknown>) {
  const safe = () => job().catch((e) => console.warn("[email] background job failed:", e instanceof Error ? e.message : e));
  try {
    after(safe);
  } catch {
    void safe();
  }
}

export async function toCustomer(build: (b: T.Brand) => Email): Promise<SendResult> {
  return sendEmail(build(await brand()));
}

export async function toAdmin(build: (b: T.Brand) => Email): Promise<SendResult> {
  const to = adminInbox();
  if (!to) return "skipped";
  return sendEmail({ ...build(await brand()), to });
}

async function proOf(id?: string) {
  if (!id) return null;
  const { data } = await supabaseAdmin().from("pros").select("data").eq("id", id).maybeSingle();
  return (data?.data as Pro) ?? null;
}

/* ---------------- events ---------------- */

export const emailBookingCreated = (b: Booking, visits: number) =>
  later(async () => {
    await toCustomer((br) => T.bookingReceived(b, br, visits));
    await toAdmin((br) => T.adminNewBooking(b, br, visits));
  });

export const emailCleanerConfirmed = (b: Booking, laterVisits: number) =>
  later(async () => {
    const pro = await proOf(b.proId);
    await toCustomer((br) => T.cleanerConfirmed(b, pro, br, laterVisits));
  });

export const emailRescheduled = (b: Booking, from: { date: string; time: string }, outcome: "retained" | "removed" | "none", moved: number, why?: string) =>
  later(async () => {
    await toCustomer((br) => T.rescheduled(b, from, outcome, br, moved));
    if (outcome === "removed") await toAdmin((br) => T.adminNeedsPartner(b, why || "Previous cleaner not free at the new time", br));
  });

export const emailHoursChanged = (b: Booking, fromHours: number, fromTotal: number, outcome: "retained" | "removed" | "none", visits: number, money?: { extraPence: number; refundPence: number }) =>
  later(async () => {
    await toCustomer((br) => T.hoursChanged(b, fromHours, fromTotal, outcome, br, visits, money));
    if (outcome === "removed") await toAdmin((br) => T.adminNeedsPartner(b, "Previous cleaner not free for the new length", br));
  });

/** One cancelled booking (one-off, or one cleaning of a plan — the plan continues) */
export const emailCancelled = (b: Booking) =>
  later(async () => {
    let planContinues: { next?: Booking } | undefined;
    if (b.series) {
      const { data } = await supabaseAdmin().from("bookings").select("data").eq("data->series->>id", b.series.id).in("status", ["pending", "confirmed"]);
      const next = (data ?? []).map((r) => r.data as Booking).filter((x) => `${x.date}${x.time}` > `${b.date}${b.time}`).sort((x, y) => `${x.date}${x.time}`.localeCompare(`${y.date}${y.time}`))[0];
      planContinues = { next };
    }
    await toCustomer((br) => T.cancelled(b, br, planContinues));
  });

export const emailPlanCancelled = (series: BookingSeries, visits: Booking[], byAdmin?: { reason?: string }, problems: string[] = []) =>
  later(async () => {
    await toCustomer((br) => T.planCancelled(series, visits, br, byAdmin));
    if (problems.length) await toAdmin((br) => T.adminAttention(`plan:${series.id}`, `Plan ${series.id} cancellation needs attention`, problems.map((p, i) => [`Problem ${i + 1}`, p] as [string, string]), br, "plans"));
  });

export const emailRefundCompleted = (b: Booking, refundId: string, amountPence: number, reference?: string) => later(() => toCustomer((br) => T.refundCompleted(b, refundId, amountPence, reference, br)));

export const emailPaymentFailed = (b: Booking, reason: string) =>
  later(async () => {
    await toCustomer((br) => T.paymentFailed(b, reason, br));
    await toAdmin((br) =>
      T.adminAttention(
        `payment_failed:${b.ref}:${b.payment?.attempt ?? 0}:${b.status}`,
        `Payment failed — ${b.ref}`,
        [
          ["Customer", `${b.customer.name} · ${b.customer.email}`],
          ["When", `${b.date} ${b.time}`],
          ["Reason", reason],
        ],
        br,
        "payments",
      ),
    );
  });

/** A visit cancelled automatically because it wasn't paid 4 hours before (only that visit) */
export const emailUnpaidCancelled = (b: Booking) => later(() => toCustomer((br) => T.unpaidCancelled(b, br)));

export const emailRefundFailed = (b: Booking, refundId: string, amountPence: number, reason: string, attempt: number) =>
  later(() =>
    toAdmin((br) =>
      T.adminAttention(
        `refund_failed:${refundId}:${attempt}`,
        `Refund failed — ${b.ref}`,
        [
          ["Customer", `${b.customer.name} · ${b.customer.email}`],
          ["Amount", `£${(amountPence / 100).toFixed(2)}`],
          ["Reason", reason],
        ],
        br,
      ),
    ),
  );

export const emailProApplication = (pro: Pick<Pro, "id" | "name" | "email" | "phone" | "postcode" | "experience">) => later(() => toAdmin((br) => T.adminProApplication(pro, br)));

export const emailContact = (c: Parameters<typeof T.adminContact>[0]) => later(() => toAdmin((br) => T.adminContact(c, br)));

/* ---------------- reminders (the day before) ---------------- */

const ukToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date());

/**
 * Email every customer whose cleaning is TOMORROW (UK date), unless they switched reminders off. Safe to run many times a day:
 * each booking gets its reminder only once. Runs from the daily timer and when the admin opens the dashboard.
 */
export async function sendTomorrowReminders() {
  const tomorrow = toISODate(addDays(new Date(`${ukToday()}T12:00:00Z`), 1));
  const { data } = await supabaseAdmin().from("bookings").select("data").in("status", ["pending", "confirmed"]).eq("data->>date", tomorrow);
  const ids = [...new Set((data ?? []).map((r) => (r.data as Booking).customerId).filter((id) => id !== undefined))];
  const { data: people } = ids.length ? await supabaseAdmin().from("customers").select("id, data").in("id", ids) : { data: [] };
  const optedOut = new Set((people ?? []).filter((c) => (c.data as Customer).smsReminders === false).map((c) => c.id as string));
  let sent = 0;
  for (const row of data ?? []) {
    const b = row.data as Booking;
    if (b.customerId && optedOut.has(b.customerId)) continue;
    const pro = await proOf(b.proId);
    if ((await toCustomer((br) => T.reminder(b, pro, br))) === "sent") sent++;
  }
  return { date: tomorrow, candidates: data?.length ?? 0, sent };
}
