import type { Booking, Pro } from "@/types";
import { fromISODate } from "./utils";
import { hoursUntil, POLICY } from "./policy";

/** Travel / buffer time kept free between two jobs of the same partner */
export const BUFFER_MINUTES = 30;
const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const minutes = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
};

/** Every time the customer said they can do: main time first, then alternatives */
export const customerTimes = (b: Booking) => [...new Set([b.time, ...(b.altTimes ?? []), ...(b.requestedTimes ?? [])])].sort();

/**
 * Reasons this partner might not suit the job at `time`. Empty = good fit.
 * These are warnings for the admin, who can still assign.
 */
export function partnerWarnings(pro: Pro, b: Booking, time: string, bookings: Booking[]): string[] {
  const out: string[] = [];
  if (pro.status !== "approved") out.push(`Application ${pro.status}`);
  if (!pro.services.includes(b.serviceId)) out.push("Doesn't offer this service");
  const day = WEEKDAY[fromISODate(b.date).getDay()];
  if (pro.availability.length && !pro.availability.includes(day)) out.push(`Doesn't usually work on ${day}`);
  if (pro.blockedDates?.includes(b.date)) out.push("Has blocked this date");
  const start = minutes(time);
  const end = start + b.options.hours * 60 + BUFFER_MINUTES;
  for (const other of bookings) {
    if (other.ref === b.ref || other.proId !== pro.id || other.date !== b.date) continue;
    if (other.status !== "pending" && other.status !== "confirmed") continue;
    const os = minutes(other.time);
    const oe = os + other.options.hours * 60 + BUFFER_MINUTES;
    if (start < oe && os < end) out.push(`Busy ${other.time}–${String(Math.floor((os + other.options.hours * 60) / 60)).padStart(2, "0")}:${String((os + other.options.hours * 60) % 60).padStart(2, "0")} (${other.ref})`);
  }
  return out;
}

/** Waiting for a partner and starting within the confirmation window — needs attention now */
export const isUrgent = (b: Booking) => b.status === "pending" && !b.proId && hoursUntil(b) > 0 && hoursUntil(b) <= POLICY.confirmWithinHours;
export const needsPartner = (b: Booking) => b.status === "pending" && !b.proId && hoursUntil(b) > 0;
