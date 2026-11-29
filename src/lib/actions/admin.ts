"use server";

import type { AdminUser, Booking } from "@/types";
import { currentUser, supabaseAdmin, STAFF_ROLES } from "@/lib/supabase/server";
import { customerTimes, partnerChecks } from "@/lib/assign";
import { applyChange, proBookings, readBooking, readPro } from "@/lib/booking-change";
import { uid } from "@/lib/utils";
import { isUpcoming } from "@/lib/policy";
import { readSeries, saveSeries, seriesVisits, topUpAll } from "@/lib/series-server";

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
      if (series) await saveSeries({ ...series, proId: pro.id });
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
    return await topUpAll();
  } catch {
    return 0;
  }
}
