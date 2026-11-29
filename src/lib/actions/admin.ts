"use server";

import type { AdminUser, Booking } from "@/types";
import { currentUser, supabaseAdmin, STAFF_ROLES } from "@/lib/supabase/server";
import { customerTimes, partnerChecks } from "@/lib/assign";
import { applyChange, proBookings, readBooking, readPro } from "@/lib/booking-change";
import { uid } from "@/lib/utils";
import type { BookingSeries, RefundRecord } from "@/types";
import { FREQ_NAME } from "@/lib/series";
import { cancelOne, cancelPlan, chargeDue, listRefunds, notifyAdmins, previewOne, previewPlan, setRefundStatus, type Actor, type Preview } from "@/lib/cancellation-server";
import { isUpcoming } from "@/lib/policy";
import { readSeries, seriesVisits, topUpAll, updateActiveSeries } from "@/lib/series-server";

type Result = { ok: true; booking: Booking; warnings: string[]; others?: Booking[]; skipped?: string[] } | { ok: false; error: string };

async function staff() {
  const user = await currentUser();
  if (!user || !STAFF_ROLES.includes(user.role)) return null;
  const { data } = await supabaseAdmin().from("admins").select("data").eq("id", user.id).maybeSingle();
  const admin = data?.data as AdminUser | undefined;
  return admin?.active ? admin : null;
}

async function record(admin: AdminUser, action: string, target: string) {
  const id = uid("act");
  await supabaseAdmin().from("activity").insert({ id, data: { id, at: new Date().toISOString(), actorId: admin.id, actorName: admin.name, category: "Bookings", action, target } });
}

/**
 * Admin assigns (or replaces) the partner at one of the customer's chosen times.
 * Hard conflicts (busy, blocked day, doesn't offer the service, not approved) are refused here and again
 * inside the locked database step; soft ones (not a usual work day) are returned as warnings.
 */
export async function assignPartnerAction(ref: string, proId: string, time: string, alsoFuture = false): Promise<Result> {
  try {
    const admin = await staff();
    if (!admin) return { ok: false, error: "Only admins can assign partners." };
    const row = await readBooking(ref);
    if (!row) return { ok: false, error: "Booking not found." };
    const b = row.booking;
    if (b.status === "cancelled" || b.status === "completed") return { ok: false, error: `This booking is ${b.status}.` };
    const times = customerTimes(b);
    if (!times.includes(time)) return { ok: false, error: "Choose one of the times the customer selected." };
    if (b.proId === proId && b.time === time) return { ok: false, error: "This partner is already assigned at that time." };
    const pro = await readPro(proId);
    if (!pro) return { ok: false, error: "Partner not found." };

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
    if (!res.ok) return { ok: false, error: res.code === "partner_busy" ? `${pro.name} was just booked at that time by someone else. Pick another partner or time.` : res.message };
    await record(admin, `${replacing ? "Replaced partner with" : "Assigned"} ${pro.name} for ${b.date} at ${time}`, ref);

    // Repeat booking: make this partner the regular one and give them every later visit they're free for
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
          reason: "Regular partner for the repeat booking",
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
    return { ok: true, booking, warnings: check.soft, others, skipped };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Something went wrong." };
  }
}

/** Admin removes the partner; the booking goes back to the "Needs partner" queue. */
export async function unassignPartnerAction(ref: string): Promise<Result> {
  try {
    const admin = await staff();
    if (!admin) return { ok: false, error: "Only admins can change partners." };
    const row = await readBooking(ref);
    if (!row || !row.booking.proId) return { ok: false, error: "No partner to remove." };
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
    await record(admin, "Removed partner — waiting for a new partner", ref);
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
    return n;
  } catch {
    return 0;
  }
}

/* ---------------- Cancellations & refunds (admin) ---------------- */

const adminActor = (a: AdminUser): Actor => ({ id: a.id, role: "admin", name: a.name, staffRole: a.role });
const pounds = (p: number) => `£${(p / 100).toFixed(2)}`;

/** What cancelling would refund — `fullRefund` = cancelled by Ginnara, refund everything */
export async function adminCancelPreviewAction(ref: string, fullRefund = false): Promise<{ ok: true; preview: Preview } | { ok: false; error: string }> {
  const admin = await staff();
  if (!admin) return { ok: false, error: "Only admins can cancel bookings." };
  const r = await previewOne(ref, { fullRefund });
  return r.ok ? r : { ok: false, error: r.message };
}

/** Admin cancels one booking (or one visit of a plan — the plan continues) on behalf of the customer */
export async function adminCancelBookingAction(ref: string, reason: string, fullRefund = false): Promise<Result> {
  try {
    const admin = await staff();
    if (!admin) return { ok: false, error: "Only admins can cancel bookings." };
    if (!reason.trim()) return { ok: false, error: "Add a reason for the cancellation." };
    const r = await cancelOne(ref, adminActor(admin), { reason, fullRefund });
    if (!r.ok) return { ok: false, error: r.message };
    await record(admin, `Cancelled booking${fullRefund ? " (full refund)" : ""}: refund ${pounds(r.settlement.refundPence)}, fee ${pounds(r.settlement.feePence)}`, ref);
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
  const r = await setRefundStatus(id, status, adminActor(admin), note);
  if (!r.ok) return { ok: false as const, error: r.message };
  await record(admin, `Refund ${status === "pending" ? "retried" : `marked ${status}`} (${pounds(r.refund.amountPence)})${note ? ` — ${note.slice(0, 80)}` : ""}`, r.refund.bookingRef);
  const { data } = await supabaseAdmin().from("bookings").select("data").eq("id", r.refund.bookingRef).maybeSingle();
  return { ok: true as const, refund: r.refund, booking: data?.data as Booking | undefined };
}
