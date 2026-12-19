import "server-only";
import type { Booking, BookingSeries } from "@/types";
import { supabaseAdmin } from "@/lib/supabase/server";
import { partnerChecks } from "@/lib/assign";
import { proBookings, readPro } from "@/lib/booking-change";
import { hoursUntil, POLICY } from "@/lib/policy";
import { HORIZON_DAYS, plannedDate } from "@/lib/series";
import { addDays, bookingRef, toISODate } from "@/lib/utils";

export async function readSeries(id: string) {
  const { data } = await supabaseAdmin().from("booking_series").select("data").eq("id", id).maybeSingle();
  return (data?.data as BookingSeries) ?? null;
}

export async function saveSeries(s: BookingSeries) {
  const { error } = await supabaseAdmin().from("booking_series").upsert({ id: s.id, data: s });
  if (error) throw new Error(error.message);
}

/** Update a plan only while it is still active — a cancelled plan can never be switched back on by a late update */
export async function updateActiveSeries(s: BookingSeries) {
  const { data, error } = await supabaseAdmin().from("booking_series").update({ data: { ...s, active: true } }).eq("id", s.id).eq("active", true).select("id");
  if (error) throw new Error(error.message);
  return !!data?.length;
}

async function stillActive(id: string) {
  const { data } = await supabaseAdmin().from("booking_series").select("active").eq("id", id).maybeSingle();
  return !!data?.active;
}

/** All visits of a series, by visit number */
export async function seriesVisits(id: string) {
  const { data, error } = await supabaseAdmin().from("bookings").select("data, updated_at").eq("data->series->>id", id);
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => ({ booking: r.data as Booking, updatedAt: r.updated_at as string })).sort((a, b) => a.booking.series!.index - b.booking.series!.index);
}

export async function uniqueRef() {
  for (let i = 0; i < 8; i++) {
    const ref = bookingRef();
    const { data } = await supabaseAdmin().from("bookings").select("id").eq("id", ref).maybeSingle();
    if (!data) return ref;
  }
  throw new Error("Couldn't create a booking reference. Please try again.");
}

/**
 * Create the missing visits of a repeat booking up to HORIZON_DAYS ahead.
 * New visits get the regular partner when they're free, otherwise they wait for the admin.
 */
export async function topUpSeries(series: BookingSeries): Promise<Booking[]> {
  if (!series.active) return [];
  const limit = toISODate(addDays(new Date(), HORIZON_DAYS));
  const pro = series.proId ? await readPro(series.proId) : null;
  const jobs = pro ? await proBookings(pro.id) : [];
  const created: Booking[] = [];
  let idx = series.lastIndex + 1;
  for (; plannedDate(series, idx) <= limit; idx++) {
    const date = plannedDate(series, idx);
    if (hoursUntil({ date, time: series.time }) < POLICY.minNoticeHours) continue; // too soon (series was idle)
    if (!(await stillActive(series.id))) break; // the plan was cancelled meanwhile
    const ref = await uniqueRef();
    let visit: Booking = {
      ...series.template,
      ref,
      date,
      time: series.time,
      status: "pending",
      customerId: series.customerId,
      series: { id: series.id, index: idx, frequency: series.frequency, ...(series.groupId ? { groupId: series.groupId, perWeek: series.perWeek } : {}) },
      createdAt: new Date().toISOString(),
    };
    if (pro && pro.status === "approved" && partnerChecks(pro, visit, series.time, jobs).hard.length === 0) {
      visit = { ...visit, proId: pro.id, status: "confirmed", assignedAt: new Date().toISOString() };
      jobs.push(visit);
    }
    const { error } = await supabaseAdmin().from("bookings").insert({ id: ref, data: visit });
    if (error) {
      if (error.code === "23505") continue; // this visit was just created by another request
      throw new Error(error.message);
    }
    created.push(visit);
  }
  if (idx - 1 > series.lastIndex) await updateActiveSeries({ ...series, lastIndex: idx - 1 });
  return created;
}

/** The linked plans of a 2–3 times a week booking (one per day), or just this plan */
export async function groupOf(series: BookingSeries): Promise<BookingSeries[]> {
  if (!series.groupId) return [series];
  const { data, error } = await supabaseAdmin().from("booking_series").select("data").eq("data->>groupId", series.groupId);
  if (error) throw new Error(error.message);
  const list = (data ?? []).map((r) => r.data as BookingSeries);
  return list.length ? list.sort((a, b) => a.id.localeCompare(b.id)) : [series];
}

/** Top up every active series (optionally only one customer's) */
export async function topUpAll(customerId?: string) {
  let q = supabaseAdmin().from("booking_series").select("data").eq("active", true);
  if (customerId) q = q.eq("customer_id", customerId);
  const { data } = await q;
  let n = 0;
  for (const row of data ?? []) n += (await topUpSeries(row.data as BookingSeries)).length;
  return n;
}
