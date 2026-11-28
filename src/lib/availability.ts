import { addDays, toISODate } from "./utils";
import { londonTime, POLICY } from "./policy";

/**
 * Booking availability: customers can book ANY date and time, as long as it starts at least
 * POLICY.minNoticeHours (24h) from now and within BOOKING_WINDOW_DAYS. The admin then assigns a partner,
 * picking one of the customer's preferred times.
 */
export const BOOKING_WINDOW_DAYS = 60;

/** Start times offered every day, 07:00–22:00 in 30-minute steps */
export const ALL_SLOTS = Array.from({ length: 31 }, (_, i) => {
  const mins = 7 * 60 + i * 30;
  return `${String(Math.floor(mins / 60)).padStart(2, "0")}:${mins % 60 ? "30" : "00"}`;
});

const lastBookableDate = () => toISODate(addDays(new Date(), BOOKING_WINDOW_DAYS));

/** A start time can be booked if it is at least 24h away (UK time) and inside the booking window. */
export function slotBookable(date: string, time: string) {
  if (!date || !time || date > lastBookableDate()) return false;
  return londonTime(date, time).getTime() - Date.now() >= POLICY.minNoticeHours * 3600_000;
}

export function dateAvailability(iso: string): "past" | "unavailable" | "available" {
  if (iso < toISODate(new Date())) return "past";
  if (iso > lastBookableDate()) return "unavailable";
  return ALL_SLOTS.some((t) => slotBookable(iso, t)) ? "available" : "unavailable";
}

export function slotsFor(iso: string) {
  return ALL_SLOTS.map((time) => ({ time, available: slotBookable(iso, time) }));
}

/** First bookable date and time, e.g. for "Earliest available" labels. */
export function nextAvailableSlot() {
  for (let i = 0; i <= BOOKING_WINDOW_DAYS; i++) {
    const iso = toISODate(addDays(new Date(), i));
    const t = ALL_SLOTS.find((s) => slotBookable(iso, s));
    if (t) return { date: iso, time: t };
  }
  return null;
}
