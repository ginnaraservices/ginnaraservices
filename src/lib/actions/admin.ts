"use server";

import type { AdminUser, Booking } from "@/types";
import { currentUser, supabaseAdmin, STAFF_ROLES } from "@/lib/supabase/server";
import { customerTimes, partnerChecks } from "@/lib/assign";
import { applyChange, proBookings, readBooking, readPro } from "@/lib/booking-change";
import { uid } from "@/lib/utils";
import { emailBookingCreated, emailCancelled, emailCleanerConfirmed, emailPlanCancelled, emailRefundCompleted, emailRefundFailed, later, sendTomorrowReminders, siteUrl, toAdmin } from "@/lib/email/notify";
import { adminInbox, disabledKinds, emailConfigured, sendEmail, setDisabledKinds } from "@/lib/email/send";
import { brand } from "@/lib/email/notify";
import { offerEmail } from "@/lib/email/templates";
import { oneClickUrl, unsubscribeUrl } from "@/lib/email/unsubscribe";
import { EMAIL_KINDS, type EmailLogEntry } from "@/lib/email/kinds";
import type { BookingSeries, RefundRecord } from "@/types";
import { FREQ_NAME } from "@/lib/series";
import { randomUUID } from "node:crypto";
import { PARTNER_PANEL } from "@/lib/features";
import { z } from "zod";
import type { Coupon, Customer, Pro } from "@/types";
import { createLogin, deletePerson, sendInvite, tableOf, type PersonKind } from "@/lib/people-server";
import { cancelOne, cancelPlan, cancelUnpaid, chargeDue, completeFinished, listRefunds, notifyAdmins, previewOne, previewPlan, setRefundStatus, type Actor, type Preview } from "@/lib/cancellation-server";
import { createBookingFor, rescheduleFor } from "@/lib/booking-server";
import type { BookingDraft } from "@/lib/bookings";
import { hoursUntil, isUnpaid, isUpcoming } from "@/lib/policy";
import { readSeries, seriesVisits, topUpAll, updateActiveSeries } from "@/lib/series-server";
import { chargeBooking, stripeRefund } from "@/lib/payments-server";
import { changeHoursFor, quoteHours } from "@/lib/hours-server";

type Result = { ok: true; booking: Booking; warnings: string[]; others?: Booking[]; skipped?: string[] } | { ok: false; error: string };

async function staff() {
  const user = await currentUser();
  if (!user || !STAFF_ROLES.includes(user.role)) return null;
  const { data } = await supabaseAdmin().from("admins").select("data").eq("id", user.id).maybeSingle();
  const admin = data?.data as AdminUser | undefined;
  return admin?.active ? admin : null;
}

async function record(admin: AdminUser, action: string, target: string, category = "Bookings") {
  const id = uid("act");
  await supabaseAdmin().from("activity").insert({ id, data: { id, at: new Date().toISOString(), actorId: admin.id, actorName: admin.name, category, action, target } });
}

/**
 * Admin assigns (or replaces) the cleaner at one of the customer's chosen times.
 * Hard conflicts (busy, blocked day, doesn't offer the service, not approved) are refused here and again
 * inside the locked database step; soft ones (not a usual work day) are returned as warnings.
 */
export async function assignPartnerAction(ref: string, proId: string, time: string, alsoFuture = false): Promise<Result> {
  try {
    const admin = await staff();
    if (!admin) return { ok: false, error: "Only admins can assign cleaners." };
    const row = await readBooking(ref);
    if (!row) return { ok: false, error: "Booking not found." };
    const b = row.booking;
    if (b.status === "cancelled" || b.status === "completed") return { ok: false, error: `This booking is ${b.status}.` };
    const times = customerTimes(b);
    if (!times.includes(time)) return { ok: false, error: "Choose one of the times the customer selected." };
    if (b.proId === proId && b.time === time) return { ok: false, error: "This cleaner is already assigned at that time." };
    const pro = await readPro(proId);
    if (!pro) return { ok: false, error: "Cleaner not found." };

    const booking: Booking = { ...b, proId: pro.id, time, requestedTimes: b.requestedTimes ?? times, altTimes: [], status: "confirmed", assignedAt: new Date().toISOString() };
    const check = partnerChecks(pro, booking, time, await proBookings(pro.id));
    if (check.hard.length) return { ok: false, error: `${pro.name} can't take this job: ${check.hard.join("; ")}.` };

    const replacing = !!b.proId && b.proId !== pro.id;
    const res = await applyChange(ref, row.updatedAt, booking, {
      kind: replacing ? "reassigned" : "assigned",
      prevDate: b.date,
      prevTime: b.time,
      newDate: b.date,
      newTime: time,
      prevProId: b.proId,
      newProId: pro.id,
      partnerOutcome: replacing ? "replaced" : "assigned",
      actorId: admin.id,
      actorRole: admin.role,
      actorName: admin.name,
    });
    if (!res.ok) return { ok: false, error: res.code === "partner_busy" ? `${pro.name} was just booked at that time by someone else. Pick another cleaner or time.` : res.message };
    await record(admin, `${replacing ? "Replaced cleaner with" : "Assigned"} ${pro.name} for ${b.date} at ${time}`, ref);

    // Repeat booking: make this cleaner the regular one and give them every later visit they're free for
    const others: Booking[] = [];
    const skipped: string[] = [];
    if (alsoFuture && b.series) {
      const series = await readSeries(b.series.id);
      if (series) await updateActiveSeries({ ...series, proId: pro.id });
      const jobs = await proBookings(pro.id);
      const later = (await seriesVisits(b.series.id)).filter((v) => v.booking.series!.index > b.series!.index && isUpcoming(v.booking) && v.booking.proId !== pro.id);
      for (const v of later) {
        const vb: Booking = { ...v.booking, proId: pro.id, status: "confirmed", assignedAt: new Date().toISOString(), altTimes: [], requestedTimes: v.booking.requestedTimes ?? customerTimes(v.booking) };
        const c = partnerChecks(pro, vb, vb.time, jobs);
        if (c.hard.length) {
          skipped.push(`${v.booking.date}: ${c.hard.join("; ")}`);
          continue;
        }
        const r = await applyChange(vb.ref, v.updatedAt, vb, {
          kind: v.booking.proId ? "reassigned" : "assigned",
          prevDate: vb.date,
          prevTime: vb.time,
          newDate: vb.date,
          newTime: vb.time,
          prevProId: v.booking.proId,
          newProId: pro.id,
          partnerOutcome: v.booking.proId ? "replaced" : "assigned",
          reason: "Regular cleaner for the repeat booking",
          actorId: admin.id,
          actorRole: admin.role,
          actorName: admin.name,
        });
        if (!r.ok) {
          skipped.push(`${v.booking.date}: ${r.message}`);
          continue;
        }
        jobs.push(vb);
        others.push(vb);
      }
      await record(admin, `Made ${pro.name} the regular partner: ${others.length} later visit(s) assigned${skipped.length ? `, ${skipped.length} skipped` : ""}`, ref);
    }
    emailCleanerConfirmed(booking, others.length);
    return { ok: true, booking, warnings: check.soft, others, skipped };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Something went wrong." };
  }
}

/** Admin removes the cleaner; the booking goes back to the "Needs a cleaner" queue. */
export async function unassignPartnerAction(ref: string): Promise<Result> {
  try {
    const admin = await staff();
    if (!admin) return { ok: false, error: "Only admins can change cleaners." };
    const row = await readBooking(ref);
    if (!row || !row.booking.proId) return { ok: false, error: "No cleaner to remove." };
    const b = row.booking;
    const times = b.requestedTimes ?? customerTimes(b);
    const booking: Booking = { ...b, proId: undefined, status: "pending", assignedAt: undefined, altTimes: times.filter((t) => t !== b.time), requestedTimes: times };
    const res = await applyChange(ref, row.updatedAt, booking, {
      kind: "unassigned",
      prevDate: b.date,
      prevTime: b.time,
      newDate: b.date,
      newTime: b.time,
      prevProId: b.proId,
      partnerOutcome: "removed",
      actorId: admin.id,
      actorRole: admin.role,
      actorName: admin.name,
    });
    if (!res.ok) return { ok: false, error: res.message };
    await record(admin, "Removed cleaner — waiting for a new cleaner", ref);
    return { ok: true, booking, warnings: [] };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Something went wrong." };
  }
}

/** Create any missing upcoming visits of all repeat bookings (runs when the admin opens the dashboard) */
export async function topUpAllSeriesAction(): Promise<number> {
  try {
    if (!(await staff())) return 0;
    const n = await topUpAll();
    await chargeDue();
    await cancelUnpaid();
    await completeFinished();
    later(sendTomorrowReminders);
    return n;
  } catch {
    return 0;
  }
}

/* ---------------- Booking for a customer, moving a booking ---------------- */

/** Admin takes a booking by phone for an existing customer */
export async function adminCreateBookingAction(customerId: string, draft: BookingDraft): Promise<{ ok: true; booking: Booking; visits: number } | { ok: false; error: string }> {
  const admin = await staff();
  if (!admin) return { ok: false, error: "Only admins can book for a customer." };
  const res = await createBookingFor(customerId, draft, true);
  if (!res.ok) return res;
  await record(admin, `Booked ${res.booking.serviceName} for ${res.booking.customer.name}`, res.booking.ref);
  emailBookingCreated(res.booking, res.visits);
  return res;
}

/** Admin moves a booking — any future time, without the customer's 24h limit */
export async function adminRescheduleAction(ref: string, date: string, time: string, reason = "", scope: "one" | "future" = "one") {
  try {
    const admin = await staff();
    if (!admin) return { ok: false as const, error: "Only admins can move bookings." };
    const row = await readBooking(ref);
    if (!row) return { ok: false as const, error: "Booking not found." };
    if (!(hoursUntil({ date, time }) > 0)) return { ok: false as const, error: "Choose a time in the future." };
    const res = await rescheduleFor(row, date, time, reason, scope, { id: admin.id, role: admin.role, name: admin.name });
    if (res.ok) await record(admin, `Moved booking from ${row.booking.date} ${row.booking.time} to ${date} ${time}${res.moved > 1 ? ` (${res.moved} visits)` : ""}`, ref);
    return res;
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : "Something went wrong." };
  }
}

/** Staff change a booking's hours (more or fewer), any time before it starts */
export async function adminQuoteHoursAction(ref: string, hours: number, scope: "one" | "future" = "one") {
  const admin = await staff();
  if (!admin) return { ok: false as const, error: "Only admins can change bookings." };
  const row = await readBooking(ref);
  if (!row) return { ok: false as const, error: "Booking not found." };
  return quoteHours(row, Number(hours), scope, { id: admin.id, role: admin.role, name: admin.name, staff: true });
}

export async function adminChangeHoursAction(ref: string, hours: number, scope: "one" | "future" = "one") {
  try {
    const admin = await staff();
    if (!admin) return { ok: false as const, error: "Only admins can change bookings." };
    const row = await readBooking(ref);
    if (!row) return { ok: false as const, error: "Booking not found." };
    const res = await changeHoursFor(row, Number(hours), scope, { id: admin.id, role: admin.role, name: admin.name, staff: true });
    if (res.ok) await record(admin, `Changed hours ${row.booking.options.hours}h → ${hours}h${res.changed > 1 ? ` (${res.changed} visits)` : ""}`, ref);
    return res;
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : "Something went wrong." };
  }
}

/* ---------------- Cancellations & refunds (admin) ---------------- */

const adminActor = (a: AdminUser): Actor => ({ id: a.id, role: "admin", name: a.name, staffRole: a.role });
const pounds = (p: number) => `£${(p / 100).toFixed(2)}`;

/** What cancelling would refund — `fullRefund` = cancelled by Ginnara, refund everything */
export async function adminCancelPreviewAction(ref: string, fullRefund = false): Promise<{ ok: true; preview: Preview } | { ok: false; error: string }> {
  const admin = await staff();
  if (!admin) return { ok: false, error: "Only admins can cancel bookings." };
  const r = await previewOne(ref, { fullRefund, afterStart: true });
  return r.ok ? r : { ok: false, error: r.message };
}

/** Admin cancels one booking (or one visit of a plan — the plan continues) on behalf of the customer */
export async function adminCancelBookingAction(ref: string, reason: string, fullRefund = false): Promise<Result> {
  try {
    const admin = await staff();
    if (!admin) return { ok: false, error: "Only admins can cancel bookings." };
    if (!reason.trim()) return { ok: false, error: "Add a reason for the cancellation." };
    const r = await cancelOne(ref, adminActor(admin), { reason, fullRefund, afterStart: true });
    if (!r.ok) return { ok: false, error: r.message };
    await record(admin, `Cancelled booking${fullRefund ? " (full refund)" : ""}: refund ${pounds(r.settlement.refundPence)}, fee ${pounds(r.settlement.feePence)}`, ref);
    emailCancelled(r.booking);
    return { ok: true, booking: r.booking, warnings: [] };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Something went wrong." };
  }
}

export async function adminPlanPreviewAction(seriesId: string, fullRefund = false) {
  const admin = await staff();
  if (!admin) return { ok: false as const, error: "Only admins can cancel plans." };
  const r = await previewPlan(seriesId, { fullRefund });
  if (!r.ok) return { ok: false as const, error: r.message };
  return { ok: true as const, rows: r.rows, totals: r.totals, completed: r.completed, alreadyCancelled: r.alreadyCancelled, active: r.series.active };
}

/** Admin stops a whole weekly / fortnightly plan: every upcoming visit is cancelled, each refunded on its own */
export async function adminCancelPlanAction(seriesId: string, reason: string, fullRefund = false) {
  try {
    const admin = await staff();
    if (!admin) return { ok: false as const, error: "Only admins can cancel plans." };
    if (!reason.trim()) return { ok: false as const, error: "Add a reason for the cancellation." };
    const r = await cancelPlan(seriesId, adminActor(admin), { reason, fullRefund });
    if (!r.ok) return { ok: false as const, error: r.message };
    const refund = r.cancelled.reduce((t, c) => t + c.settlement.refundPence, 0);
    await record(admin, `Cancelled ${FREQ_NAME[r.series.frequency].toLowerCase()} plan ${seriesId}: ${r.cancelled.length} visit(s), refunds ${pounds(refund)}`, seriesId);
    if (r.problems.length) await notifyAdmins("Plan cancellation needs attention", `${seriesId}: ${r.problems.join("; ")}`);
    if (r.wasActive || r.cancelled.length) emailPlanCancelled(r.series, r.cancelled.map((c) => c.booking), { reason }, r.problems);
    return { ok: true as const, bookings: r.cancelled.map((c) => c.booking), refundPence: refund, problems: r.problems };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : "Something went wrong." };
  }
}

export async function adminRefundsAction(): Promise<RefundRecord[]> {
  if (!(await staff())) return [];
  return listRefunds();
}

export async function adminSeriesAction(): Promise<BookingSeries[]> {
  if (!(await staff())) return [];
  const { data } = await supabaseAdmin().from("booking_series").select("data").order("created_at", { ascending: false });
  return (data ?? []).map((r) => r.data as BookingSeries);
}

/**
 * Settle a refund (owner/manager only): completed with the payment reference, failed with a reason,
 * or retry a failed one. Completed refunds can't be changed — no double refunds.
 */
export async function adminSetRefundAction(id: string, status: "completed" | "failed" | "pending", note = "") {
  const admin = await staff();
  if (!admin || (admin.role !== "owner" && admin.role !== "manager")) return { ok: false as const, error: "Only the owner or a manager can settle refunds." };
  if (status === "failed" && !note.trim()) return { ok: false as const, error: "Add the reason the refund failed." };
  let r = await setRefundStatus(id, status, adminActor(admin), note);
  if (!r.ok) return { ok: false as const, error: r.message };
  if (status === "pending" && r.refund.provider === "stripe") {
    // Try the refund through Stripe again straight away
    const out = await stripeRefund(r.refund.bookingRef);
    const latest = (await listRefunds()).find((x) => x.id === id);
    if (latest) r = { ok: true, refund: latest };
    await record(admin, `Refund retried through Stripe — ${out}`, r.refund.bookingRef);
    const { data } = await supabaseAdmin().from("bookings").select("data").eq("id", r.refund.bookingRef).maybeSingle();
    return { ok: true as const, refund: r.refund, booking: data?.data as Booking | undefined };
  }
  await record(admin, `Refund ${status === "pending" ? "retried" : `marked ${status}`} (${pounds(r.refund.amountPence)})${note ? ` — ${note.slice(0, 80)}` : ""}`, r.refund.bookingRef);
  const { data } = await supabaseAdmin().from("bookings").select("data").eq("id", r.refund.bookingRef).maybeSingle();
  const booking = data?.data as Booking | undefined;
  if (booking && status === "completed") emailRefundCompleted(booking, r.refund.id, r.refund.amountPence, r.refund.providerRefundId);
  if (booking && status === "failed") emailRefundFailed(booking, r.refund.id, r.refund.amountPence, r.refund.failureReason ?? note, r.refund.attempts);
  return { ok: true as const, refund: r.refund, booking };
}

/** Charge a booking's saved card again after a failed payment (e.g. the customer topped up or changed card) */
export async function adminRetryChargeAction(ref: string): Promise<{ ok: true; booking: Booking; result: string } | { ok: false; error: string }> {
  const admin = await staff();
  if (!admin || (admin.role !== "owner" && admin.role !== "manager")) return { ok: false, error: "Only the owner or a manager can take payments." };
  const row = await readBooking(String(ref));
  if (!row) return { ok: false, error: "Booking not found." };
  if (row.booking.billing !== "stripe") return { ok: false, error: "This booking isn't paid by card through Stripe." };
  if (!isUnpaid(row.booking.paymentStatus) || row.booking.status === "cancelled") return { ok: false, error: "Only a failed payment of an open booking can be charged again." };
  const result = await chargeBooking(row.booking.ref, { retry: true });
  await record(admin, `Charged the card again — ${result}`, row.booking.ref, "Payments");
  const after = await readBooking(row.booking.ref);
  return { ok: true, booking: after!.booking, result };
}

export type AdminPayment = {
  id: string;
  bookingRef?: string;
  customerId: string;
  seriesId?: string;
  kind: string;
  status: string;
  amountPence: number;
  intentId?: string;
  card?: string;
  attempt?: number;
  failureCode?: string;
  failure?: string;
  paidAt?: string;
  createdAt: string;
  attempts: { no: number; kind: string; status: string; code?: string; message?: string; at: string; intentId?: string }[];
};

/** Every Stripe payment with its attempts (Admin → Payments → Card payments). Read-only: payments are only ever marked paid by Stripe. */
export async function adminPaymentsAction(): Promise<{ ok: true; installed: boolean; payments: AdminPayment[] } | { ok: false; error: string }> {
  if (!(await staff())) return { ok: false, error: "Staff only." };
  const db = supabaseAdmin();
  const { data, error } = await db.from("payments").select("*").neq("status", "requires_payment").order("created_at", { ascending: false }).limit(1000);
  if (error) return { ok: true, installed: false, payments: [] };
  const { data: tries } = await db.from("payment_attempts").select("booking_ref, kind, attempt_no, status, failure_code, failure_message, created_at, stripe_payment_intent_id").order("created_at", { ascending: true }).limit(5000);
  const byRef = new Map<string, AdminPayment["attempts"]>();
  for (const t of tries ?? []) {
    const list = byRef.get(t.booking_ref) ?? [];
    list.push({ no: t.attempt_no, kind: t.kind, status: t.status, code: t.failure_code ?? undefined, message: t.failure_message ?? undefined, at: t.created_at, intentId: t.stripe_payment_intent_id ?? undefined });
    byRef.set(t.booking_ref, list);
  }
  return {
    ok: true,
    installed: true,
    payments: (data ?? []).map((r) => ({
      id: r.id,
      bookingRef: r.booking_ref ?? undefined,
      customerId: r.customer_id,
      seriesId: r.series_id ?? undefined,
      kind: r.kind,
      status: r.status,
      amountPence: r.amount_pence,
      intentId: r.stripe_payment_intent_id ?? undefined,
      card: r.card_label ?? undefined,
      attempt: r.attempt ?? undefined,
      failureCode: r.failure_code ?? undefined,
      failure: r.failure_message ?? undefined,
      paidAt: r.paid_at ?? undefined,
      createdAt: r.created_at,
      attempts: (r.booking_ref && byRef.get(r.booking_ref)) || [],
    })),
  };
}

/* ---------------- Emails (admin) ---------------- */

async function ownerOrManager() {
  const admin = await staff();
  return admin && (admin.role === "owner" || admin.role === "manager") ? admin : null;
}

/** Email settings + the latest emails sent (for Admin → Emails) */
export async function adminEmailOverviewAction(): Promise<{ ok: true; configured: boolean; from: string; inbox: string; site: string; disabled: string[]; log: EmailLogEntry[] } | { ok: false; error: string }> {
  if (!(await ownerOrManager())) return { ok: false, error: "Only the owner or a manager can manage emails." };
  const { data } = await supabaseAdmin().from("email_log").select("id, kind, to_email, subject, booking_ref, status, error, created_at").order("created_at", { ascending: false }).limit(60);
  const log: EmailLogEntry[] = (data ?? []).map((r) => ({ id: r.id, kind: r.kind, toEmail: r.to_email, subject: r.subject, bookingRef: r.booking_ref ?? undefined, status: r.status, error: r.error ?? undefined, createdAt: r.created_at }));
  return { ok: true, configured: emailConfigured(), from: process.env.EMAIL_FROM ?? "", inbox: adminInbox(), site: siteUrl(), disabled: await disabledKinds(), log };
}

export async function adminSetEmailKindAction(kind: string, on: boolean) {
  const admin = await ownerOrManager();
  if (!admin) return { ok: false as const, error: "Only the owner or a manager can manage emails." };
  if (!EMAIL_KINDS.some((k) => k.kind === kind)) return { ok: false as const, error: "Unknown email type." };
  const current = await disabledKinds();
  const next = on ? current.filter((k) => k !== kind) : Array.from(new Set([...current, kind]));
  await setDisabledKinds(next);
  await record(admin, `${on ? "Turned on" : "Turned off"} "${EMAIL_KINDS.find((k) => k.kind === kind)!.label}" emails`, "Emails");
  return { ok: true as const, disabled: next };
}

/** Sends a test email to the admin inbox to check the domain and settings */
export async function adminSendTestEmailAction() {
  const admin = await ownerOrManager();
  if (!admin) return { ok: false as const, error: "Only the owner or a manager can send test emails." };
  const to = adminInbox();
  if (!to) return { ok: false as const, error: "No admin inbox is set (EMAIL_ADMIN)." };
  const res = await toAdmin((br) => ({
    key: `test:${Date.now()}`,
    kind: "test",
    to,
    subject: "Ginnara test email — your emails are working",
    html: `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6"><h2 style="color:#f2602b">Emails are working ✓</h2><p>This test was sent by ${admin.name} from the Ginnara admin panel through Resend.</p><p>Customers will receive emails from <strong>${process.env.EMAIL_FROM}</strong>, and replies come to this inbox.</p><p style="color:#6b625b;font-size:12px">${br.site}</p></div>`,
    text: `Emails are working. Sent by ${admin.name} from the Ginnara admin panel.`,
  }));
  return res === "sent" ? { ok: true as const, to } : { ok: false as const, error: res === "failed" ? "Resend refused the email — check the domain is verified and the API key is correct (see the log below)." : "Email isn't configured on the server." };
}

export async function adminSendRemindersAction() {
  if (!(await ownerOrManager())) return { ok: false as const, error: "Only the owner or a manager can send reminders." };
  const r = await sendTomorrowReminders();
  return { ok: true as const, ...r };
}

/* ---------------- Offer emails ---------------- */

/** Active customers who ticked "Offers and news" */
async function offerAudience(): Promise<Customer[]> {
  const { data, error } = await supabaseAdmin().from("customers").select("data").eq("data->>marketing", "true");
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => r.data as Customer).filter((c) => c.marketing === true && c.status !== "suspended" && !!c.email?.includes("@"));
}

/** How many customers an offer email would go to (for the confirm box) */
export async function adminOfferAudienceAction() {
  if (!(await ownerOrManager())) return { ok: false as const, error: "Only the owner or a manager can email offers." };
  return { ok: true as const, count: (await offerAudience()).length, configured: emailConfigured(), off: (await disabledKinds()).includes("offer") };
}

/**
 * Emails one discount code to every customer who agreed to offers. Each customer gets a given code
 * at most once (the email key includes the code's id), so pressing Send again only reaches new subscribers.
 */
export async function adminSendOfferAction(couponId: string) {
  const admin = await ownerOrManager();
  if (!admin) return { ok: false as const, error: "Only the owner or a manager can email offers." };
  if (!emailConfigured()) return { ok: false as const, error: "Email isn't set up on the server." };
  if ((await disabledKinds()).includes("offer")) return { ok: false as const, error: "Offer emails are switched off in Settings → Emails." };
  const { data } = await supabaseAdmin().from("coupons").select("data").eq("id", couponId).maybeSingle();
  const coupon = data?.data as Coupon | undefined;
  if (!coupon) return { ok: false as const, error: "This code isn't saved yet. Please wait a moment and try again." };
  if (!coupon.active) return { ok: false as const, error: `${coupon.code} is switched off. Turn it on before emailing it.` };
  const people = await offerAudience();
  const br = await brand();
  const tally = { sent: 0, already: 0, failed: 0 };
  for (const c of people) {
    const r = await sendEmail(offerEmail(c, coupon, br, unsubscribeUrl(br.site, c.id), oneClickUrl(br.site, c.id)));
    if (r === "sent") tally.sent++;
    else if (r === "duplicate") tally.already++;
    else if (r === "failed") tally.failed++;
    if (r === "sent" || r === "failed") await new Promise((done) => setTimeout(done, 550)); // stay under Resend's rate limit
  }
  await record(admin, `Emailed offer to ${tally.sent} customer${tally.sent === 1 ? "" : "s"}`, coupon.code, "Coupons");
  return { ok: true as const, total: people.length, ...tally };
}

/* ---------------- Adding and deleting people ---------------- */

const person = { name: z.string().trim().min(2).max(80), email: z.string().trim().toLowerCase().email().max(120), phone: z.string().trim().min(6).max(30) };
const newCustomer = z.object(person);
const newPro = z.object({
  ...person,
  postcode: z.string().trim().min(5).max(10),
  services: z.array(z.string()).min(1, "Choose at least one service").max(20),
  experience: z.string().max(60),
  qualifications: z.string().max(1000),
  bio: z.string().max(1000),
  // A real photo of the cleaner is required: no stock placeholder
  avatar: z.string().max(1_500_000).regex(/^data:image\/(png|jpeg|webp);base64,/, "Please upload a photo of the cleaner."),
});

/** Create the login and profile together, then email a link to set their own password */
async function addPerson<T extends { id: string }>(kind: PersonKind, name: string, email: string, build: (id: string) => T) {
  const admin = await staff();
  if (!admin) return { ok: false as const, error: "Only admins can add people." };
  const db = supabaseAdmin();
  const noLogin = kind === "pro" && !PARTNER_PANEL;
  if (noLogin && (await db.from("pros").select("id").eq("data->>email", email).limit(1)).data?.length) return { ok: false as const, error: "A cleaner with this email already exists." };
  const login = noLogin ? { id: randomUUID(), isNew: false, link: "" } : await createLogin(email, kind);
  if ("error" in login) return { ok: false as const, error: login.error };
  const row = build(login.id);
  const { error } = await db.from(tableOf(kind)).insert({ id: login.id, data: row });
  if (error) {
    if (login.isNew) await db.auth.admin.deleteUser(login.id);
    return { ok: false as const, error: "We couldn't save the profile. Please try again." };
  }
  const emailed = noLogin || (await sendInvite(email, name, login.link, kind));
  await record(admin, kind === "customer" ? "Added customer" : "Added cleaner", name, kind === "customer" ? "Customers" : "Cleaners");
  return { ok: true as const, row, emailed };
}

export async function adminAddCustomerAction(input: z.input<typeof newCustomer>) {
  const parsed = newCustomer.safeParse(input);
  if (!parsed.success) return { ok: false as const, error: parsed.error.issues[0].message };
  const v = parsed.data;
  const [firstName, ...rest] = v.name.split(/\s+/);
  return addPerson("customer", v.name, v.email, (id): Customer => ({ ...v, id, firstName, lastName: rest.join(" "), password: "", addresses: [], createdAt: new Date().toISOString(), marketing: false, smsReminders: true, status: "active" }));
}

export async function adminAddProAction(input: z.input<typeof newPro>) {
  const parsed = newPro.safeParse(input);
  if (!parsed.success) return { ok: false as const, error: parsed.error.issues[0].message };
  const v = parsed.data;
  return addPerson("pro", v.name, v.email, (id): Pro => ({
    ...v,
    id,
    password: "",
    postcode: v.postcode.toUpperCase(),
    availability: ["Mon", "Tue", "Wed", "Thu", "Fri"],
    blockedDates: [],
    rating: 0,
    jobs: 0,
    status: "approved",
    createdAt: new Date().toISOString(),
  }));
}

/** Delete someone's profile AND login. Refused while they still have upcoming cleanings. */
export async function adminDeletePersonAction(kind: PersonKind, id: string, name: string) {
  const admin = await staff();
  if (!admin) return { ok: false as const, error: "Only admins can delete people." };
  if (kind !== "customer" && kind !== "pro") return { ok: false as const, error: "Unknown account type." };
  try {
    const problem = await deletePerson(kind, id);
    if (problem) return { ok: false as const, error: problem };
  } catch {
    return { ok: false as const, error: "Something went wrong. Please try again." };
  }
  await record(admin, kind === "customer" ? "Deleted customer" : "Deleted cleaner", String(name).slice(0, 80), kind === "customer" ? "Customers" : "Cleaners");
  return { ok: true as const };
}
