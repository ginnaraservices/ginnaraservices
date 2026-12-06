import "server-only";
import type { Booking, BookingEvent, Pro } from "@/types";
import { supabaseAdmin } from "@/lib/supabase/server";

/** Read a booking together with its row version (used to reject stale edits). */
export async function readBooking(ref: string) {
  const { data } = await supabaseAdmin().from("bookings").select("data, updated_at").eq("id", ref).maybeSingle();
  if (!data) return null;
  return { booking: data.data as Booking, updatedAt: data.updated_at as string };
}

export async function readPro(id: string) {
  const { data } = await supabaseAdmin().from("pros").select("data").eq("id", id).maybeSingle();
  return (data?.data as Pro) ?? null;
}

/** The partner's live jobs (all dates) — used for the server-side availability check */
export async function proBookings(proId: string) {
  const { data, error } = await supabaseAdmin().from("bookings").select("data").eq("pro_id", proId).in("status", ["pending", "confirmed"]);
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => r.data as Booking);
}

export type ChangeEvent = Omit<BookingEvent, "id" | "bookingRef" | "createdAt">;

export type ChangeResult = { ok: true } | { ok: false; code: "partner_busy" | "booking_changed" | "booking_not_found" | "error"; message: string };

/**
 * Save a booking change and its history entry in ONE locked database step (apply_booking_change).
 * The database re-checks the partner for overlapping jobs under a lock, so two changes at once can't double-book.
 */
export async function applyChange(ref: string, expectedUpdated: string | null, booking: Booking, event: ChangeEvent | null): Promise<ChangeResult> {
  const { error } = await supabaseAdmin().rpc("apply_booking_change", {
    p_ref: ref,
    p_expected_updated: expectedUpdated,
    p_data: booking,
    p_event: event
      ? {
          kind: event.kind,
          prev_date: event.prevDate ?? null,
          prev_time: event.prevTime ?? null,
          new_date: event.newDate ?? null,
          new_time: event.newTime ?? null,
          prev_pro_id: event.prevProId ?? null,
          new_pro_id: event.newProId ?? null,
          partner_outcome: event.partnerOutcome ?? null,
          reason: event.reason ?? null,
          actor_id: event.actorId ?? null,
          actor_role: event.actorRole ?? null,
          actor_name: event.actorName ?? null,
          details: event.details ?? null,
        }
      : null,
  });
  if (!error) return { ok: true };
  const m = error.message ?? "";
  if (m.includes("partner_busy")) return { ok: false, code: "partner_busy", message: "This cleaner already has a job at that time." };
  if (m.includes("booking_changed")) return { ok: false, code: "booking_changed", message: "This booking was just changed by someone else. Please refresh and try again." };
  if (m.includes("booking_not_found")) return { ok: false, code: "booking_not_found", message: "Booking not found." };
  if (m.includes("apply_booking_change")) return { ok: false, code: "error", message: "The database update for rescheduling hasn't been installed yet (run migration 0004)." };
  return { ok: false, code: "error", message: m || "Something went wrong. Please try again." };
}

type EventRow = {
  id: string;
  booking_ref: string;
  kind: BookingEvent["kind"];
  prev_date: string | null;
  prev_time: string | null;
  new_date: string | null;
  new_time: string | null;
  prev_pro_id: string | null;
  new_pro_id: string | null;
  partner_outcome: BookingEvent["partnerOutcome"] | null;
  reason: string | null;
  actor_id: string | null;
  actor_role: string | null;
  actor_name: string | null;
  details: Record<string, unknown> | null;
  created_at: string;
};

export async function readHistory(ref: string): Promise<BookingEvent[]> {
  const { data, error } = await supabaseAdmin().from("booking_events").select("*").eq("booking_ref", ref).order("created_at", { ascending: false }).limit(50);
  if (error) return [];
  return (data as EventRow[]).map((r) => ({
    id: r.id,
    bookingRef: r.booking_ref,
    kind: r.kind,
    prevDate: r.prev_date ?? undefined,
    prevTime: r.prev_time ?? undefined,
    newDate: r.new_date ?? undefined,
    newTime: r.new_time ?? undefined,
    prevProId: r.prev_pro_id ?? undefined,
    newProId: r.new_pro_id ?? undefined,
    partnerOutcome: r.partner_outcome ?? undefined,
    reason: r.reason ?? undefined,
    actorId: r.actor_id ?? undefined,
    actorRole: r.actor_role ?? undefined,
    actorName: r.actor_name ?? undefined,
    details: r.details ?? undefined,
    createdAt: r.created_at,
  }));
}
