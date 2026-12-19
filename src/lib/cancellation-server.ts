import "server-only";
import type { Booking, BookingSeries, CancellationType, CancelledBy, PartnerNotice, RefundRecord } from "@/types";
import { supabaseAdmin } from "@/lib/supabase/server";
import { applyChange, readBooking } from "@/lib/booking-change";
import { groupOf, readSeries, seriesVisits } from "@/lib/series-server";
import { CHARGE_BEFORE_HOURS, fromPence, hoursUntil, isUpcoming, PAY_CUTOFF_HOURS, retryHours, settle, toPence, type Settlement } from "@/lib/policy";
import { addDays, toISODate, uid } from "@/lib/utils";
import { chargeBooking, reconcile, STALE_MS, stripeFee, stripeRefund } from "@/lib/payments-server";
import { emailUnpaidCancelled } from "@/lib/email/notify";

export type Actor = { id: string; role: CancelledBy; name: string; staffRole?: string };
type Fail = { ok: false; code: string; message: string };
const fail = (code: string, message: string): Fail => ({ ok: false, code, message });

export const OTHER_ACCOUNT =
  "This booking belongs to a different account. You may have signed in as someone else (for example the admin) in another tab. Please refresh the page and sign in with the account that made this booking.";

const POLICY_TEXT = "More than 24h: 100% · 24h to 4h: 50% · under 4h: 0%";

/* ---------------- Notifications ---------------- */

export async function notifyAdmins(title: string, body: string) {
  const id = uid("ntf");
  await supabaseAdmin().from("notifications").insert({ id, data: { id, type: "booking", title, body, createdAt: new Date().toISOString(), read: false, section: "bookings" } });
}

/** In-app notice for a cleaning partner (they read it in their dashboard) */
export async function noticeToPartner(proId: string | undefined, title: string, body: string, bookingRef?: string) {
  if (!proId) return;
  const id = uid("pn");
  await supabaseAdmin().from("partner_notices").insert({ id, pro_id: proId, data: { id, title, body, bookingRef, createdAt: new Date().toISOString() } });
}

export async function partnerNotices(proId: string): Promise<PartnerNotice[]> {
  const { data } = await supabaseAdmin().from("partner_notices").select("id, data, read, created_at").eq("pro_id", proId).order("created_at", { ascending: false }).limit(50);
  return (data ?? []).map((r) => ({ ...(r.data as Omit<PartnerNotice, "read">), id: r.id, read: r.read, createdAt: r.created_at }));
}

export async function markNoticesRead(proId: string) {
  await supabaseAdmin().from("partner_notices").update({ read: true }).eq("pro_id", proId).eq("read", false);
}

/* ---------------- Automatic charge 24h before ---------------- */

/**
 * Charge every visit that starts within the next 24 hours and hasn't been charged yet.
 * Stripe bookings (billing "stripe") charge the saved card. Older bookings made before Stripe was connected
 * have no billing and are only marked as collected (provider "demo") — they are never charged through Stripe.
 */
export async function chargeDue(filter: { customerId?: string } = {}) {
  const today = toISODate(new Date());
  const until = toISODate(addDays(new Date(), 2));
  let q = supabaseAdmin().from("bookings").select("data, updated_at").in("status", ["pending", "confirmed"]).gte("data->>date", today).lte("data->>date", until);
  if (filter.customerId) q = q.eq("customer_id", filter.customerId);
  const { data } = await q;
  let n = 0;
  for (const row of data ?? []) {
    const b = row.data as Booking;
    const h = hoursUntil(b);
    if (b.billing === "stripe") {
      if (h <= PAY_CUTOFF_HOURS || h > CHARGE_BEFORE_HOURS) continue; // the 4-hour cutoff is handled by cancelUnpaid
      const st = b.paymentStatus ?? "authorised";
      // First attempt 24h before (also finishes a charge that was interrupted while "processing")
      if (st === "authorised" || st === "processing") {
        if ((await chargeBooking(b.ref)) === "paid") n++;
      } else if (st === "failed" && retryDue(b, h)) {
        if ((await chargeBooking(b.ref, { retry: true })) === "paid") n++;
      }
      continue;
    }
    if ((b.paymentStatus ?? "authorised") !== "authorised" || h <= 0 || h > CHARGE_BEFORE_HOURS) continue;
    const amountPence = toPence(b.pricing.total);
    const res = await applyChange(b.ref, row.updated_at as string, { ...b, paymentStatus: "paid", payment: { amountPence, chargedAt: new Date().toISOString(), provider: "demo" } }, {
      kind: "charged",
      newDate: b.date,
      newTime: b.time,
      partnerOutcome: "none",
      actorRole: "system",
      actorName: "Automatic charge (24h before)",
      details: { amount_pence: amountPence, provider: "demo" },
    });
    if (res.ok) n++;
  }
  // Cancellation fees whose card charge was interrupted
  const { data: fees } = await supabaseAdmin().from("bookings").select("data").eq("status", "cancelled").eq("data->>billing", "stripe").eq("data->>paymentStatus", "processing");
  for (const r of fees ?? []) await stripeFee((r.data as Booking).ref);
  return n;
}

/** Retry schedule after a failed automatic charge: one more try each time the visit passes a retry point (default 12h and 6h before) */
function retryDue(b: Booking, hoursLeft: number) {
  const done = Math.max(1, b.payment?.tries ?? 1) - 1; // retries already made in this payment cycle
  const points = retryHours();
  return done < points.length && hoursLeft <= points[done];
}

/* ---------------- 4-hour cutoff ---------------- */

const SYSTEM: Actor = { id: "system", role: "system", name: "Automatic payment check" };
export const UNPAID_REASON = "payment_not_received_before_cutoff";

/**
 * Visits still unpaid 4 hours before they start are cancelled — ONLY that visit; the rest of a plan carries on.
 * Before cancelling, Stripe is asked directly whether the visit was paid after all (a webhook may be late),
 * and a visit that was never charged gets one last attempt. Payments Stripe is still processing are left alone.
 */
export async function cancelUnpaid(filter: { customerId?: string } = {}) {
  const from = toISODate(addDays(new Date(), -1));
  const until = toISODate(addDays(new Date(), 1));
  let q = supabaseAdmin().from("bookings").select("data").in("status", ["pending", "confirmed"]).eq("data->>billing", "stripe").gte("data->>date", from).lte("data->>date", until);
  if (filter.customerId) q = q.eq("customer_id", filter.customerId);
  const { data } = await q;
  const cancelled: Booking[] = [];
  for (const row of data ?? []) {
    const b = row.data as Booking;
    const h = hoursUntil(b);
    // Only between the cutoff and the end of the clean (older ones are left to the admin)
    if (h > PAY_CUTOFF_HOURS || h <= -b.options.hours) continue;
    const st = b.paymentStatus ?? "authorised";
    if (st === "paid" || st === "refunded" || st === "partially_refunded") continue;
    if (st === "processing" && Date.now() - Date.parse(b.payment?.claimedAt ?? "") <= STALE_MS) continue; // a charge is running right now
    if (st === "authorised" || st === "processing") {
      // Never charged (e.g. no card until now, or the job missed it): one last attempt
      if ((await chargeBooking(b.ref)) === "paid") continue;
    }
    const truth = await reconcile(b.ref);
    if (truth === "paid") continue;
    if (truth === "processing") {
      if (h <= 0) await notifyAdmins("Payment still processing", `${b.ref} (${b.date} ${b.time}) has started but Stripe is still processing its payment. Check it in Stripe.`);
      continue;
    }
    const r = await cancelOne(b.ref, SYSTEM, { unpaid: true, afterStart: h <= 0, reason: "Payment not received before the 4-hour deadline" });
    if (!r.ok) continue;
    cancelled.push(r.booking);
    await notifyAdmins("Cancelled — not paid", `${b.customer.name}'s ${b.serviceName} on ${b.date} at ${b.time} (${b.ref}) was cancelled automatically: payment not received ${PAY_CUTOFF_HOURS}h before.${b.series ? " The rest of the plan continues." : ""}`);
    emailUnpaidCancelled(r.booking);
  }
  return cancelled;
}

/* ---------------- Finished cleans ---------------- */

/** Mark confirmed cleans as completed once they've ended, so the customer can leave a review. */
export async function completeFinished(filter: { customerId?: string } = {}) {
  let q = supabaseAdmin().from("bookings").select("data, updated_at").eq("status", "confirmed").lte("data->>date", toISODate(addDays(new Date(), 1)));
  if (filter.customerId) q = q.eq("customer_id", filter.customerId);
  const { data } = await q;
  let n = 0;
  for (const row of data ?? []) {
    const b = row.data as Booking;
    if (!b.proId || hoursUntil(b) + b.options.hours > 0) continue;
    // Only if nobody changed the booking in the meantime
    const { data: saved } = await supabaseAdmin().from("bookings").update({ data: { ...b, status: "completed" } }).eq("id", b.ref).eq("updated_at", row.updated_at).select("id");
    if (saved?.length) n++;
  }
  return n;
}

/* ---------------- Cancel one booking ---------------- */

export type CancelOpts = {
  type?: CancellationType;
  reason?: string;
  /** Admin only: refund everything regardless of timing (e.g. cancelled by us) */
  fullRefund?: boolean;
  /** Admin only: also allow cleans that have started or finished (e.g. the cleaner didn't turn up) */
  afterStart?: boolean;
  /** Reject unless the booking belongs to this customer */
  customerId?: string;
  /** Reject unless the booking belongs to this repeat plan */
  seriesId?: string;
  /** Automatic cancellation at the 4-hour cutoff: nothing was paid, so no fee and no refund; stops if it got paid meanwhile */
  unpaid?: boolean;
};

function check(b: Booking | undefined, opts: CancelOpts): Fail | null {
  if (!b) return fail("not_found", "Booking not found.");
  if (opts.customerId && b.customerId !== opts.customerId) return fail("forbidden", OTHER_ACCOUNT);
  if (opts.seriesId && b.series?.id !== opts.seriesId) return fail("forbidden", "This cleaning isn't part of that plan.");
  if (b.status === "cancelled") return fail("already_cancelled", "This booking is already cancelled.");
  if (b.paymentStatus === "processing") return fail("busy", "We're taking the payment for this booking right now. Please try again in a minute.");
  if (opts.afterStart) return null;
  if (b.status === "completed") return fail("not_cancellable", "Completed cleanings can't be cancelled.");
  if (hoursUntil(b) <= 0) return fail("started", "This cleaning has already started, so it can't be cancelled online. Please contact support.");
  return null;
}

export type Preview = {
  ref: string;
  serviceName: string;
  date: string;
  time: string;
  hours: number;
  status: Booking["status"];
  paymentStatus: NonNullable<Booking["paymentStatus"]>;
  seriesId?: string;
  visit?: number;
  hasPartner: boolean;
} & Pick<Settlement, "pct" | "pricePence" | "chargedPence" | "refundPence" | "feePence" | "chargeNowPence" | "feeUncollected" | "outcome">;

const toPreview = (b: Booking, s: Settlement): Preview => ({
  ref: b.ref,
  serviceName: b.serviceName,
  date: b.date,
  time: b.time,
  hours: Math.round(s.hours * 100) / 100,
  status: b.status,
  paymentStatus: b.paymentStatus ?? "authorised",
  seriesId: b.series?.id,
  visit: b.series ? b.series.index + 1 : undefined,
  hasPartner: !!b.proId,
  pct: s.pct,
  pricePence: s.pricePence,
  chargedPence: s.chargedPence,
  refundPence: s.refundPence,
  feePence: s.feePence,
  chargeNowPence: s.chargeNowPence,
  feeUncollected: s.feeUncollected,
  outcome: s.outcome,
});

export async function previewOne(ref: string, opts: CancelOpts = {}): Promise<{ ok: true; preview: Preview } | Fail> {
  const row = await readBooking(ref);
  const bad = check(row?.booking, opts);
  if (bad) return bad;
  return { ok: true, preview: toPreview(row!.booking, settle(row!.booking, { fullRefund: opts.fullRefund })) };
}

/**
 * Cancel one booking (one-off or one visit of a plan) in one locked database step.
 * The refund is calculated here from the booking's current start time; the partner is released and notified.
 * Safe to call twice or concurrently: only the first succeeds, the others get "already cancelled".
 */
export async function cancelOne(ref: string, actor: Actor, opts: CancelOpts = {}): Promise<{ ok: true; booking: Booking; settlement: Settlement } | Fail> {
  for (let attempt = 0; attempt < 3; attempt++) {
    let row = await readBooking(ref);
    if (row?.booking.paymentStatus === "processing" && row.booking.status !== "cancelled") {
      // A card charge was interrupted: finish it first (does nothing while it's still running)
      await chargeBooking(ref);
      row = await readBooking(ref);
    }
    const bad = check(row?.booking, opts);
    if (bad) return bad;
    const b = row!.booking;
    if (opts.unpaid && !["authorised", "failed", "requires_action"].includes(b.paymentStatus ?? "authorised")) return fail("paid", "This booking has been paid.");
    const viaStripe = b.billing === "stripe";
    let updatedAt = row!.updatedAt;
    if (b.status === "completed") {
      // The database only cancels open bookings, so reopen this one first
      const { data: open } = await supabaseAdmin().from("bookings").update({ data: { ...b, status: "confirmed" } }).eq("id", ref).eq("updated_at", updatedAt).select("updated_at");
      if (!open?.length) continue;
      updatedAt = open[0].updated_at as string;
    }
    const s = opts.unpaid ? { ...settle(b, { fullRefund: true }), paymentAfter: "expired" as const } : settle(b, { fullRefund: opts.fullRefund });
    const now = new Date().toISOString();
    const type: CancellationType = opts.type ?? (b.series ? "single_visit" : "one_off");
    const reason = opts.reason?.trim().slice(0, 300) || undefined;

    const booking: Booking = {
      ...b,
      status: "cancelled",
      cancelledAt: now,
      proId: undefined,
      assignedAt: undefined,
      refundPct: s.pct,
      refundAmount: fromPence(s.refundPence),
      cancellationFee: fromPence(s.feePence),
      refundedAt: undefined,
      paymentStatus: s.chargeNowPence && viaStripe ? "processing" : s.paymentAfter,
      // Stripe: the fee is charged to the saved card right after this step (stripeFee)
      ...(s.chargeNowPence
        ? viaStripe
          ? { payment: { amountPence: s.chargeNowPence, provider: "stripe" as const, claimedAt: now } }
          : { payment: { amountPence: s.chargeNowPence, chargedAt: now, provider: "demo" as const } }
        : { payment: b.payment }),
      refund: { status: s.refundPence > 0 ? "pending" : "not_applicable", pct: s.pct, amountPence: s.refundPence, feePence: s.feePence, provider: b.payment?.provider === "stripe" ? "stripe" : "manual", attempts: s.refundPence > 0 ? 1 : undefined },
      cancellation: {
        at: now,
        by: actor.role,
        byName: actor.name,
        type,
        reason,
        hoursBefore: Math.round(s.hours * 100) / 100,
        prevStatus: b.status,
        prevProId: b.proId,
        fullRefundOverride: opts.fullRefund || undefined,
        feeUncollected: s.feeUncollected || undefined,
        reasonCode: opts.unpaid ? UNPAID_REASON : undefined,
      },
    };
    const details = {
      type,
      by: actor.role,
      hours_before: Math.round(s.hours * 100) / 100,
      refund_pct: s.pct,
      price_pence: s.pricePence,
      charged_pence: s.chargedPence,
      charged_now_pence: s.chargeNowPence,
      refund_pence: s.refundPence,
      fee_pence: s.feePence,
      outcome: s.outcome,
      prev_status: b.status,
      payment_before: b.paymentStatus ?? "authorised",
      payment_after: s.paymentAfter,
      full_refund_override: !!opts.fullRefund,
      ...(opts.unpaid ? { reason_code: UNPAID_REASON } : {}),
    };
    const { error } = await supabaseAdmin().rpc("cancel_booking", {
      p_ref: ref,
      p_expected_updated: updatedAt,
      p_data: booking,
      p_event: { prev_pro_id: b.proId ?? null, partner_outcome: b.proId ? "removed" : "none", reason: reason ?? null, actor_id: actor.id, actor_role: actor.staffRole ?? actor.role, actor_name: actor.name, details },
      p_refund:
        s.refundPence > 0
          ? { original_pence: s.chargedPence, refund_pct: s.pct, amount_pence: s.refundPence, fee_pence: s.feePence, provider: b.payment?.provider === "stripe" ? "stripe" : "manual", policy: opts.fullRefund ? "Full refund (cancelled by Ginnara)" : POLICY_TEXT, hours_before: Math.round(s.hours * 100) / 100, reason: reason ?? null, cancelled_by: actor.role }
          : null,
    });
    if (error) {
      const m = error.message ?? "";
      if (m.includes("booking_changed") || m.includes("not_cancellable")) continue; // re-read and decide again
      if (m.includes("refunds_one_per_booking")) return fail("already_cancelled", "This booking is already cancelled.");
      if (m.includes("cancel_booking")) return fail("error", "The database update for cancellations hasn't been installed yet (run migration 0006).");
      return fail("error", m || "Something went wrong. Please try again.");
    }
    const when = `${b.date} at ${b.time}`;
    await noticeToPartner(
      b.proId,
      "Job cancelled",
      `${b.serviceName} on ${when} (${b.address.postcode}, ${ref}) was cancelled${type === "plan" ? " because the customer's repeat plan ended" : ""}. This slot is free again.`,
      ref,
    );
    if (!viaStripe) return { ok: true, booking, settlement: s };
    // Move the money: refund to the card that paid, or charge the fee. Failures are recorded and reported to the admin.
    if (s.refundPence > 0 && b.payment?.provider === "stripe") await stripeRefund(ref).catch((e) => console.error("stripe refund", ref, e));
    if (s.chargeNowPence) await stripeFee(ref).catch((e) => console.error("stripe fee", ref, e));
    return { ok: true, booking: (await readBooking(ref))?.booking ?? booking, settlement: s };
  }
  return fail("busy", "This booking was being changed at the same moment. Please refresh and try again.");
}

/* ---------------- Cancel a whole repeat plan ---------------- */

export async function previewPlan(seriesId: string, opts: { customerId?: string; fullRefund?: boolean } = {}) {
  const series = await readSeries(seriesId);
  if (!series) return fail("not_found", "Repeat plan not found.");
  if (opts.customerId && series.customerId !== opts.customerId) return fail("forbidden", OTHER_ACCOUNT);
  // 2–3 times a week: all the linked day plans are shown and cancelled together
  const visits = (await Promise.all((await groupOf(series)).map(async (x) => (await seriesVisits(x.id)).map((v) => v.booking)))).flat().sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`));
  const upcoming = visits.filter(isUpcoming);
  const rows = upcoming.map((b) => toPreview(b, settle(b, { fullRefund: opts.fullRefund })));
  return {
    ok: true as const,
    series,
    rows,
    completed: visits.filter((b) => b.status === "completed").length,
    alreadyCancelled: visits.filter((b) => b.status === "cancelled").length,
    totals: {
      refundPence: rows.reduce((t, r) => t + r.refundPence, 0),
      feePence: rows.reduce((t, r) => t + r.feePence, 0),
      chargeNowPence: rows.reduce((t, r) => t + r.chargeNowPence, 0),
    },
  };
}

/**
 * Stop a repeat plan for good: no new visits are created and every upcoming visit is cancelled,
 * each with its own refund. Completed and already-cancelled visits are never touched.
 * Re-runnable: if it stops half-way (or runs twice), running it again finishes the job without doubling anything.
 */
export async function cancelPlan(seriesId: string, actor: Actor, opts: { reason?: string; fullRefund?: boolean; customerId?: string } = {}) {
  const series = await readSeries(seriesId);
  if (!series) return fail("not_found", "Repeat plan not found.");
  if (opts.customerId && series.customerId !== opts.customerId) return fail("forbidden", OTHER_ACCOUNT);
  if (!series.groupId) return cancelOnePlan(series, actor, opts);
  // 2–3 times a week: stop every day's plan
  let first: { series: BookingSeries } | null = null;
  const cancelled: { booking: Booking; settlement: Settlement }[] = [];
  const problems: string[] = [];
  let wasActive = false;
  for (const x of await groupOf(series)) {
    const r = await cancelOnePlan(x, actor, opts);
    if (!r.ok) return r;
    if (x.id === series.id) first = r;
    wasActive ||= r.wasActive;
    cancelled.push(...r.cancelled);
    problems.push(...r.problems);
  }
  return { ok: true as const, wasActive, series: first?.series ?? series, cancelled, problems };
}

async function cancelOnePlan(series: BookingSeries, actor: Actor, opts: { reason?: string; fullRefund?: boolean }) {
  const seriesId = series.id;
  const reason = opts.reason?.trim().slice(0, 300) || undefined;

  // 1. Stop the plan first (only if still active), so no new visits are created meanwhile
  const ended: BookingSeries = { ...series, active: false, endedAt: new Date().toISOString(), cancelledBy: actor.role, cancelledByName: actor.name, cancelReason: reason };
  const { data: stopped, error } = await supabaseAdmin().from("booking_series").update({ data: ended }).eq("id", seriesId).eq("active", true).select("id");
  if (error) return fail("error", error.message);
  const wasActive = !!stopped?.length;

  // 2. Cancel every upcoming visit, one locked step each
  const visits = (await seriesVisits(seriesId)).map((v) => v.booking).filter(isUpcoming);
  const done: { booking: Booking; settlement: Settlement }[] = [];
  const problems: string[] = [];
  for (const v of visits) {
    const r = await cancelOne(v.ref, actor, { type: "plan", reason, fullRefund: opts.fullRefund, seriesId });
    if (r.ok) done.push({ booking: r.booking, settlement: r.settlement });
    else if (r.code !== "already_cancelled") problems.push(`${v.date}: ${r.message}`);
  }
  return { ok: true as const, wasActive, series: wasActive ? ended : series, cancelled: done, problems };
}

/* ---------------- Refund records (admin) ---------------- */

type RefundRow = {
  id: string;
  booking_ref: string;
  customer_id: string | null;
  series_id: string | null;
  original_pence: number;
  refund_pct: number;
  amount_pence: number;
  fee_pence: number;
  currency: string;
  status: RefundRecord["status"];
  provider: string;
  provider_refund_id: string | null;
  failure_reason: string | null;
  policy: string | null;
  hours_before: number | null;
  reason: string | null;
  cancelled_by: string | null;
  attempts: number;
  initiated_at: string;
  completed_at: string | null;
};

export const toRefund = (r: RefundRow): RefundRecord => ({
  id: r.id,
  bookingRef: r.booking_ref,
  customerId: r.customer_id ?? undefined,
  seriesId: r.series_id ?? undefined,
  originalPence: r.original_pence,
  refundPct: r.refund_pct,
  amountPence: r.amount_pence,
  feePence: r.fee_pence,
  currency: r.currency,
  status: r.status,
  provider: r.provider,
  providerRefundId: r.provider_refund_id ?? undefined,
  failureReason: r.failure_reason ?? undefined,
  policy: r.policy ?? undefined,
  hoursBefore: r.hours_before ?? undefined,
  reason: r.reason ?? undefined,
  cancelledBy: r.cancelled_by ?? undefined,
  attempts: r.attempts,
  initiatedAt: r.initiated_at,
  completedAt: r.completed_at ?? undefined,
});

export async function listRefunds(): Promise<RefundRecord[]> {
  const { data, error } = await supabaseAdmin().from("refunds").select("*").order("created_at", { ascending: false }).limit(500);
  if (error) throw new Error(error.message);
  return (data as RefundRow[]).map(toRefund);
}

/** Settle a refund: completed (with the bank/Stripe reference), failed (with a reason) or retry a failed one */
export async function setRefundStatus(id: string, status: "completed" | "failed" | "pending", actor: Actor, note = "") {
  const { data, error } = await supabaseAdmin().rpc("update_refund", {
    p_id: id,
    p_status: status,
    p_reference: status === "completed" ? note.trim().slice(0, 120) : null,
    p_failure: status === "failed" ? note.trim().slice(0, 300) || "Refund failed" : null,
    p_actor: { id: actor.id, role: actor.staffRole ?? actor.role, name: actor.name },
  });
  if (error) {
    const m = error.message ?? "";
    if (m.includes("refund_already_completed")) return fail("done", "This refund is already completed.");
    if (m.includes("bad_transition")) return fail("bad", "That change isn't allowed for this refund's current status.");
    return fail("error", m);
  }
  return { ok: true as const, refund: toRefund(data as RefundRow) };
}
