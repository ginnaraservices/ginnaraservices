"use server";

import type { AdminUser, Booking, Pro } from "@/types";
import { currentUser, supabaseAdmin, STAFF_ROLES } from "@/lib/supabase/server";
import { customerTimes } from "@/lib/assign";
import { uid } from "@/lib/utils";

type Result = { ok: true; booking: Booking } | { ok: false; error: string };

async function staff() {
  const user = await currentUser();
  if (!user || !STAFF_ROLES.includes(user.role)) return null;
  const { data } = await supabaseAdmin().from("admins").select("data").eq("id", user.id).maybeSingle();
  const admin = data?.data as AdminUser | undefined;
  return admin?.active ? admin : null;
}

async function getBooking(ref: string) {
  const { data } = await supabaseAdmin().from("bookings").select("data").eq("id", ref).maybeSingle();
  return (data?.data as Booking) ?? null;
}

async function record(admin: AdminUser, action: string, target: string, notice?: { title: string; body: string }) {
  const db = supabaseAdmin();
  const at = new Date().toISOString();
  const actId = uid("act");
  await db.from("activity").insert({ id: actId, data: { id: actId, at, actorId: admin.id, actorName: admin.name, category: "Bookings", action, target } });
  if (notice) {
    const id = uid("ntf");
    await db.from("notifications").insert({ id, data: { id, type: "booking", title: notice.title, body: notice.body, createdAt: at, read: true, section: "bookings" } });
  }
}

/**
 * Admin assigns a partner to a booking at one of the customer's chosen times.
 * The booking becomes "confirmed" and the customer can now see their partner.
 */
export async function assignPartnerAction(ref: string, proId: string, time: string): Promise<Result> {
  const admin = await staff();
  if (!admin) return { ok: false, error: "Only admins can assign partners." };
  const b = await getBooking(ref);
  if (!b) return { ok: false, error: "Booking not found." };
  if (b.status === "cancelled" || b.status === "completed") return { ok: false, error: `This booking is ${b.status}.` };
  const times = customerTimes(b);
  if (!times.includes(time)) return { ok: false, error: "Choose one of the times the customer selected." };
  const { data } = await supabaseAdmin().from("pros").select("data").eq("id", proId).maybeSingle();
  const pro = data?.data as Pro | undefined;
  if (!pro) return { ok: false, error: "Partner not found." };
  if (pro.status !== "approved") return { ok: false, error: "Only approved partners can be assigned." };

  const booking: Booking = {
    ...b,
    proId: pro.id,
    time,
    requestedTimes: b.requestedTimes ?? times,
    altTimes: [],
    status: "confirmed",
    assignedAt: new Date().toISOString(),
  };
  const { error } = await supabaseAdmin().from("bookings").update({ data: booking }).eq("id", ref);
  if (error) return { ok: false, error: error.message };
  await record(admin, `Assigned ${pro.name} for ${b.date} at ${time}`, ref);
  return { ok: true, booking };
}

/** Admin removes the partner; the booking goes back to "waiting for a partner". */
export async function unassignPartnerAction(ref: string): Promise<Result> {
  const admin = await staff();
  if (!admin) return { ok: false, error: "Only admins can change partners." };
  const b = await getBooking(ref);
  if (!b || !b.proId) return { ok: false, error: "No partner to remove." };
  const times = b.requestedTimes ?? customerTimes(b);
  const booking: Booking = { ...b, proId: undefined, status: "pending", assignedAt: undefined, altTimes: times.filter((t) => t !== b.time), requestedTimes: times };
  const { error } = await supabaseAdmin().from("bookings").update({ data: booking }).eq("id", ref);
  if (error) return { ok: false, error: error.message };
  await record(admin, "Removed partner — waiting for a new partner", ref);
  return { ok: true, booking };
}
