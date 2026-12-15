"use server";

import type { Booking, BookingEvent, BookingSeries, Coupon, Customer } from "@/types";
import type { BookingDraft } from "@/lib/bookings";
import { currentUser, supabaseAdmin, STAFF_ROLES } from "@/lib/supabase/server";
import { readBooking, readHistory } from "@/lib/booking-change";
import { all, createBookingFor, one, rescheduleFor, type Moved } from "@/lib/booking-server";
import { BOOKING_WINDOW_DAYS, slotBookable } from "@/lib/availability";
import { canReschedule, POLICY, type Settlement } from "@/lib/policy";
import { cancelOne, cancelPlan, cancelUnpaid, chargeDue, completeFinished, notifyAdmins, OTHER_ACCOUNT, previewOne, previewPlan, type Preview } from "@/lib/cancellation-server";
import { emailBookingCreated, emailCancelled, emailPlanCancelled } from "@/lib/email/notify";
import { FREQ_NAME } from "@/lib/series";
import { topUpAll } from "@/lib/series-server";
import { finishTopUp, quoteHours, startCustomerHours, type HoursChanged, type HoursQuote, type HoursStart } from "@/lib/hours-server";

type Fail = { ok: false; error: string };
const fail = (error: string): Fail => ({ ok: false, error });

/** Customer books online */
export async function createBookingAction(draft: BookingDraft): Promise<{ ok: true; booking: Booking } | Fail> {
  const user = await currentUser();
  if (!user) return fail("Please sign in to book.");
  if (user.role !== "customer") return fail("Please book with a customer account.");
  const res = await createBookingFor(user.id, draft);
  if (!res.ok) return res;
  const { booking, visits } = res;
  try {
    await notifyAdmins(
      "New booking",
      booking.series ? `${booking.customer.name} booked ${booking.serviceName} (${FREQ_NAME[booking.options.frequency as BookingSeries["frequency"]].toLowerCase()}) starting ${booking.date} at ${booking.time} (${booking.ref}) — ${visits} visits created, each needs a cleaner.` : `${booking.customer.name} booked ${booking.serviceName} for ${booking.date} at ${booking.time} (${booking.ref}).`,
    );
    emailBookingCreated(booking, visits);
  } catch {
    // The booking is saved — a missed notification mustn't look like a failed booking
  }
  return { ok: true, booking };
}

const money = (pence: number) => `£${(pence / 100).toFixed(2)}`;

function outcomeText(s: Settlement) {
  switch (s.outcome) {
    case "free":
      return "free cancellation, nothing charged";
    case "refund":
      return `${s.pct}% refund (${money(s.refundPence)}) pending${s.feePence ? `, fee ${money(s.feePence)} kept` : ""}`;
    case "fee_charged":
      return `${100 - s.pct}% cancellation fee ${money(s.feePence)} charged`;
    case "no_refund":
      return `no refund, ${money(s.feePence)} kept`;
    case "fee_uncollected":
      return `fee ${money(s.feePence)} owed but the card had failed — not collected`;
  }
}

async function customerActor() {
  const user = await currentUser();
  if (!user) return null;
  const { data } = await supabaseAdmin().from("customers").select("data").eq("id", user.id).maybeSingle();
  const name = (data?.data as Customer | undefined)?.name ?? user.email;
  return { user, actor: { id: user.id, role: "customer" as const, name } };
}

/** What cancelling this booking would cost / refund right now — calculated on the server, nothing is changed */
export async function cancelPreviewAction(ref: string): Promise<{ ok: true; preview: Preview } | Fail> {
  try {
    const me = await customerActor();
    if (!me) return fail("Please sign in again.");
    const r = await previewOne(ref, { customerId: me.user.id });
    return r.ok ? r : fail(r.message);
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Something went wrong. Please try again.");
  }
}

/**
 * Customer cancels ONE booking: a one-off booking, or a single visit of a weekly/fortnightly plan
 * (the plan stays active). The refund is decided on the server; double clicks can't cancel or refund twice.
 */
export async function cancelBookingAction(ref: string, reason = ""): Promise<{ ok: true; booking: Booking; preview: Preview } | Fail> {
  try {
    const me = await customerActor();
    if (!me) return fail("Please sign in again.");
    const r = await cancelOne(ref, me.actor, { reason, customerId: me.user.id });
    if (!r.ok) return fail(r.message);
    const b = r.booking;
    await notifyAdmins("Booking cancelled by customer", `${me.actor.name} cancelled ${ref}${b.series ? ` (one visit of their ${FREQ_NAME[b.series.frequency as BookingSeries["frequency"]].toLowerCase()} plan — the plan continues)` : ""}, ${Math.max(0, Math.floor(r.settlement.hours))}h before start: ${outcomeText(r.settlement)}.${reason ? ` Reason: “${reason.slice(0, 200)}”.` : ""}`);
    emailCancelled(b);
    return { ok: true, booking: b, preview: await previewFromBooking(b, r.settlement) };
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Something went wrong. Please try again.");
  }
}

async function previewFromBooking(b: Booking, s: Settlement): Promise<Preview> {
  return {
    ref: b.ref,
    serviceName: b.serviceName,
    date: b.date,
    time: b.time,
    hours: Math.round(s.hours * 100) / 100,
    status: b.status,
    paymentStatus: b.paymentStatus ?? "authorised",
    seriesId: b.series?.id,
    visit: b.series ? b.series.index + 1 : undefined,
    hasPartner: false,
    pct: s.pct,
    pricePence: s.pricePence,
    chargedPence: s.chargedPence,
    refundPence: s.refundPence,
    feePence: s.feePence,
    chargeNowPence: s.chargeNowPence,
    feeUncollected: s.feeUncollected,
    outcome: s.outcome,
  };
}

/** The signed-in customer's weekly / fortnightly plans */
export async function mySeriesAction(): Promise<BookingSeries[]> {
  const user = await currentUser();
  if (!user) return [];
  const { data } = await supabaseAdmin().from("booking_series").select("data").eq("customer_id", user.id);
  return (data ?? []).map((r) => r.data as BookingSeries);
}

/** Preview of cancelling a whole plan: every upcoming visit with its own refund / fee */
export async function planCancelPreviewAction(seriesId: string) {
  const me = await customerActor();
  if (!me) return { ok: false as const, error: "Please sign in again." };
  const r = await previewPlan(seriesId, { customerId: me.user.id });
  if (!r.ok) return { ok: false as const, error: r.message };
  if (!r.series.active) return { ok: false as const, error: "This plan has already been cancelled." };
  return { ok: true as const, rows: r.rows, totals: r.totals, completed: r.completed, alreadyCancelled: r.alreadyCancelled, frequency: r.series.frequency };
}

/** Customer stops their whole weekly / fortnightly plan */
export async function cancelPlanAction(seriesId: string, reason = ""): Promise<{ ok: true; bookings: Booking[]; refundPence: number; problems: string[] } | Fail> {
  try {
    const me = await customerActor();
    if (!me) return fail("Please sign in again.");
    const r = await cancelPlan(seriesId, me.actor, { reason, customerId: me.user.id });
    if (!r.ok) return fail(r.message);
    const refundPence = r.cancelled.reduce((t, c) => t + c.settlement.refundPence, 0);
    const fees = r.cancelled.reduce((t, c) => t + c.settlement.feePence, 0);
    if (r.wasActive || r.cancelled.length) {
      await notifyAdmins("Repeat plan cancelled by customer", `${me.actor.name} cancelled their ${FREQ_NAME[r.series.frequency].toLowerCase()} plan (${seriesId}): ${r.cancelled.length} upcoming visit(s) cancelled. Refunds pending ${money(refundPence)}, fees ${money(fees)}.${r.problems.length ? ` Problems: ${r.problems.join("; ")}` : ""}${reason ? ` Reason: “${reason.slice(0, 200)}”.` : ""}`);
    }
    if (r.wasActive || r.cancelled.length)
      emailPlanCancelled(
        r.series,
        r.cancelled.map((c) => c.booking),
        undefined,
        r.problems,
      );
    return { ok: true, bookings: r.cancelled.map((c) => c.booking), refundPence, problems: r.problems };
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Something went wrong. Please try again.");
  }
}

/** Customer reschedule — only MORE than 24 hours before the current start, to any time 24h+ ahead. */
export async function rescheduleBookingAction(ref: string, date: string, time: string, reason = "", scope: "one" | "future" = "one"): Promise<Moved | Fail> {
  try {
    const user = await currentUser();
    if (!user) return fail("Please sign in again.");
    const row = await readBooking(ref);
    if (!row) return fail("Booking not found.");
    const b = row.booking;
    if (b.customerId !== user.id) return fail(OTHER_ACCOUNT);
    if ((b.status === "pending" || b.status === "confirmed") && !canReschedule(b)) return fail(`Bookings can only be rescheduled more than ${POLICY.rescheduleHours} hours before the start time. Please contact support.`);
    if (!slotBookable(date, time)) return fail(`The new time must be at least ${POLICY.minNoticeHours} hours from now and within the next ${BOOKING_WINDOW_DAYS} days.`);
    return await rescheduleFor(row, date, time, reason, scope, { id: user.id, role: "customer", name: b.customer.name });
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Something went wrong. Please try again.");
  }
}

/** Customer adds hours to a booking (never fewer), more than 24 hours before it starts. */
async function customerRow(ref: string) {
  const user = await currentUser();
  if (!user) return fail("Please sign in again.");
  const row = await readBooking(ref);
  if (!row) return fail("Booking not found.");
  const b = row.booking;
  if (b.customerId !== user.id) return fail(OTHER_ACCOUNT);
  if ((b.status === "pending" || b.status === "confirmed") && !canReschedule(b)) return fail(`Hours can only be changed online more than ${POLICY.rescheduleHours} hours before the start time. Please contact us.`);
  return { ok: true as const, row, actor: { id: user.id, role: "customer", name: b.customer.name, staff: false } };
}

export async function quoteHoursAction(ref: string, hours: number, scope: "one" | "future" = "one"): Promise<HoursQuote | Fail> {
  try {
    const c = await customerRow(ref);
    if (!c.ok) return c;
    return await quoteHours(c.row, Number(hours), scope, c.actor);
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Something went wrong. Please try again.");
  }
}

/** Add hours. A paid booking pays only the extra time now; `confirm` means the bank wants the customer to approve it in the browser. */
export async function changeHoursAction(ref: string, hours: number, scope: "one" | "future" = "one"): Promise<HoursStart | Fail> {
  try {
    const c = await customerRow(ref);
    if (!c.ok) return c;
    return await startCustomerHours(c.row, Number(hours), scope, c.actor);
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Something went wrong. Please try again.");
  }
}

/** After the customer approved the extra-time payment with their bank */
export async function finishHoursAction(ref: string, intentId: string): Promise<HoursChanged | Fail> {
  try {
    const user = await currentUser();
    if (!user) return fail("Please sign in again.");
    return await finishTopUp(ref, user.id, intentId);
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Something went wrong. Please try again.");
  }
}

/** Create any missing upcoming visits of the signed-in customer's repeat bookings */
export async function topUpMySeriesAction(): Promise<number> {
  try {
    const user = await currentUser();
    if (!user || user.role !== "customer") return 0;
    const n = await topUpAll(user.id);
    await chargeDue({ customerId: user.id });
    await cancelUnpaid({ customerId: user.id });
    await completeFinished({ customerId: user.id });
    return n;
  } catch {
    return 0;
  }
}

/** Change history of one booking — for its customer or staff */
export async function bookingHistoryAction(ref: string): Promise<BookingEvent[]> {
  const user = await currentUser();
  if (!user) return [];
  if (!STAFF_ROLES.includes(user.role)) {
    const row = await readBooking(ref);
    if (!row || row.booking.customerId !== user.id) return [];
  }
  const events = await readHistory(ref);
  // Customers don't see internal partner ids
  return STAFF_ROLES.includes(user.role) ? events : events.map((e) => ({ ...e, prevProId: undefined, newProId: undefined, actorId: undefined }));
}

/** Help centre "Find my booking": reference + the email it was booked with. */
export async function findBookingAction(ref: string, email: string): Promise<Booking | null> {
  if (!/^GN-[A-Z0-9]{6}$/i.test(ref.trim()) || !email.includes("@")) return null;
  const b = await one<Booking>("bookings", ref.trim().toUpperCase());
  return b && b.customer.email.toLowerCase() === email.trim().toLowerCase() ? b : null;
}

/** Look up one discount code for the booking form (the full coupon list stays private). */
export async function checkCouponAction(code: string): Promise<Coupon | null> {
  const clean = code.trim().toUpperCase();
  if (!clean || clean.length > 30) return null;
  const coupons = await all<Coupon>("coupons");
  return coupons.find((c) => c.code.toUpperCase() === clean) ?? null;
}
