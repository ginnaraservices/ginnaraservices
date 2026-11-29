import type { Booking, Pro } from "@/types";
import { fromISODate } from "./utils";
import { hoursUntil, POLICY } from "./policy";

/** Travel / buffer time kept free between two jobs of the same partner */
export const BUFFER_MINUTES = 30;
/** Business hours used for partner schedules (partners don't set their own hours) */
export const DAY_START = 7 * 60;
export const DAY_END = 22 * 60;
export const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export const toMinutes = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
};
export const fromMinutes = (n: number) => `${String(Math.floor(n / 60)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}`;
export const endTime = (b: Pick<Booking, "time" | "options">) => fromMinutes(toMinutes(b.time) + Math.round(b.options.hours * 60));

/** Every time the customer said they can do: main time first, then alternatives */
export const customerTimes = (b: Booking) => [...new Set([b.time, ...(b.altTimes ?? []), ...(b.requestedTimes ?? [])])].sort();

const active = (b: Booking) => b.status === "pending" || b.status === "confirmed";

/** This partner's live jobs on a date (excluding one booking), sorted by start time */
export const partnerJobs = (proId: string, date: string, bookings: Booking[], exceptRef?: string) =>
  bookings.filter((o) => o.proId === proId && o.date === date && o.ref !== exceptRef && active(o)).sort((a, b) => a.time.localeCompare(b.time));

/** Jobs of this partner that overlap the booking at `time` (including the travel buffer) */
export function overlappingJobs(proId: string, b: Booking, time: string, bookings: Booking[]) {
  const start = toMinutes(time);
  const end = start + b.options.hours * 60 + BUFFER_MINUTES;
  return partnerJobs(proId, b.date, bookings, b.ref).filter((o) => {
    const os = toMinutes(o.time);
    const oe = os + o.options.hours * 60 + BUFFER_MINUTES;
    return start < oe && os < end;
  });
}

export type PartnerCheck = {
  /** Block the assignment: partner can't do this job */
  hard: string[];
  /** Warn only: the admin may still assign */
  soft: string[];
};

/** Can this partner do the booking at `time`? Hard problems block, soft ones only warn. */
export function partnerChecks(pro: Pro, b: Booking, time: string, bookings: Booking[]): PartnerCheck {
  const hard: string[] = [];
  const soft: string[] = [];
  if (pro.status !== "approved") hard.push(`Application ${pro.status}`);
  if (!pro.services.includes(b.serviceId)) hard.push("Doesn't offer this service");
  if (pro.blockedDates?.includes(b.date)) hard.push("Has blocked this date");
  for (const o of overlappingJobs(pro.id, b, time, bookings)) hard.push(`Busy ${o.time}–${endTime(o)} (${o.ref})`);
  const end = toMinutes(time) + b.options.hours * 60;
  if (end > DAY_END) soft.push(`Finishes after ${fromMinutes(DAY_END)}`);
  const day = WEEKDAY[fromISODate(b.date).getDay()];
  if (pro.availability.length && !pro.availability.includes(day)) soft.push(`Doesn't usually work on ${day}`);
  return { hard, soft };
}

/** Old helper kept for callers that only need a flat list */
export function partnerWarnings(pro: Pro, b: Booking, time: string, bookings: Booking[]): string[] {
  const c = partnerChecks(pro, b, time, bookings);
  return [...c.hard, ...c.soft];
}

/** Not cancelled/completed, still in the future and no partner yet */
export const needsPartner = (b: Booking) => active(b) && !b.proId && hoursUntil(b) > 0;
/** Needs a partner and starts within the confirmation window — needs attention now */
export const isUrgent = (b: Booking) => needsPartner(b) && hoursUntil(b) <= POLICY.confirmWithinHours;
/** Was moved by the customer and is waiting for a partner again */
export const rescheduledNeedsPartner = (b: Booking) => needsPartner(b) && !!b.rescheduledAt;
