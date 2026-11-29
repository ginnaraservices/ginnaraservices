"use server";

import type { Booking, Pro } from "@/types";
import { currentUser, supabaseAdmin } from "@/lib/supabase/server";
import type { PartnerNotice } from "@/types";
import { markNoticesRead, partnerNotices } from "@/lib/cancellation-server";

type Result = { ok: true; booking: Booking } | { ok: false; error: string };

async function approvedPro() {
  const user = await currentUser();
  if (!user || user.role !== "pro") return null;
  const { data } = await supabaseAdmin().from("pros").select("data").eq("id", user.id).maybeSingle();
  const pro = data?.data as Pro | undefined;
  return pro?.status === "approved" ? pro : null;
}

async function getBooking(ref: string) {
  const { data } = await supabaseAdmin().from("bookings").select("data").eq("id", ref).maybeSingle();
  return (data?.data as Booking) ?? null;
}

async function saveBooking(b: Booking) {
  const { error } = await supabaseAdmin().from("bookings").update({ data: b }).eq("id", b.ref);
  if (error) throw new Error(error.message);
}

/** A cleaner marks their confirmed job as done. */
export async function completeJobAction(ref: string): Promise<Result> {
  const pro = await approvedPro();
  if (!pro) return { ok: false, error: "Only approved cleaners can complete jobs." };
  const b = await getBooking(ref);
  if (!b || b.proId !== pro.id || b.status !== "confirmed") return { ok: false, error: "This job can't be completed." };
  const booking: Booking = { ...b, status: "completed" };
  await saveBooking(booking);
  await supabaseAdmin().from("pros").update({ data: { ...pro, jobs: pro.jobs + 1 } }).eq("id", pro.id);
  return { ok: true, booking };
}

/** The signed-in partner's notices (e.g. "Job cancelled") */
export async function myNoticesAction(): Promise<PartnerNotice[]> {
  const user = await currentUser();
  if (!user || user.role !== "pro") return [];
  return partnerNotices(user.id);
}

export async function markNoticesReadAction(): Promise<void> {
  const user = await currentUser();
  if (!user || user.role !== "pro") return;
  await markNoticesRead(user.id);
}
