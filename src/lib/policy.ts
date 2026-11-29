import type { Booking } from "@/types";

/** Hours until a booking starts (negative once it has started) */
export function hoursUntil(b: Pick<Booking, "date" | "time">) {
  return (londonTime(b.date, b.time).getTime() - Date.now()) / 3600000;
}

/** The moment a booking starts, read as UK (Europe/London) local time — correct on the server too. */
export function londonTime(date: string, time: string) {
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(new Date(guess))
      .map((x) => [x.type, x.value]),
  );
  const asLondon = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute);
  return new Date(guess - (asLondon - guess));
}

export const isUpcoming = (b: Booking) => (b.status === "pending" || b.status === "confirmed") && hoursUntil(b) > 0;

/* ---------- Cancellation & reschedule policy ---------- */

export const POLICY = {
  /** Cancel at least this many hours before the start: full refund */
  fullRefundHours: 24,
  /** Cancel between this and fullRefundHours: 50% refund; later than this: no refund */
  noRefundHours: 4,
  partialRefundPct: 50,
  /** Reschedule only allowed more than this many hours before the start */
  rescheduleHours: 24,
  /** New bookings (and new times when rescheduling) must start at least this far ahead */
  minNoticeHours: 24,
  /** We promise to confirm the partner within this many hours of booking */
  confirmWithinHours: 12,
};

export const POLICY_LINES = [
  `More than ${POLICY.fullRefundHours} hours before: free cancellation, full refund.`,
  `Between ${POLICY.fullRefundHours} and ${POLICY.noRefundHours} hours before: ${POLICY.partialRefundPct}% refund.`,
  `Less than ${POLICY.noRefundHours} hours before: no refund.`,
  `Rescheduling is free up to ${POLICY.rescheduleHours} hours before the start time.`,
];

const round2 = (n: number) => Math.round(n * 100) / 100;

/** What the customer gets back if they cancel right now */
export function cancellationTerms(b: Booking) {
  const hours = hoursUntil(b);
  const pct = hours >= POLICY.fullRefundHours ? 100 : hours >= POLICY.noRefundHours ? POLICY.partialRefundPct : 0;
  const refund = round2((b.pricing.total * pct) / 100);
  return { hours, pct, refund, fee: round2(b.pricing.total - refund) };
}

export const canReschedule = (b: Booking) => isUpcoming(b) && hoursUntil(b) > POLICY.rescheduleHours;

