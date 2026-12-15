import type { Booking, PaymentStatus } from "@/types";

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

/** Finish time of a clean, e.g. 10:30 + 2.5h → "13:00" */
export function endTime(time: string, hours: number) {
  const [h, m] = time.split(":").map(Number);
  const mins = (h * 60 + m + Math.round(hours * 60)) % 1440;
  return `${String(Math.floor(mins / 60)).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`;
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
  `More than ${POLICY.fullRefundHours} hours before: free cancellation — you're not charged (or fully refunded).`,
  `From ${POLICY.fullRefundHours} hours down to ${POLICY.noRefundHours} hours before: ${POLICY.partialRefundPct}% refund (${100 - POLICY.partialRefundPct}% cancellation fee).`,
  `Less than ${POLICY.noRefundHours} hours before: no refund.`,
  `Your card is charged automatically ${POLICY.fullRefundHours} hours before each clean.`,
  `Rescheduling is free up to ${POLICY.rescheduleHours} hours before the start time.`,
];

/** Card is charged automatically this many hours before each clean (the first visit is paid when booking) */
export const CHARGE_BEFORE_HOURS = 24;
/** A visit still unpaid this many hours before its start is cancelled (only that visit, never the whole plan) */
export const PAY_CUTOFF_HOURS = 4;
/** After a failed automatic charge, try again when this many hours are left (env PAYMENT_RETRY_HOURS="12,6") */
export const retryHours = () =>
  (process.env.PAYMENT_RETRY_HOURS ?? "12,6")
    .split(",")
    .map(Number)
    .filter((h) => h > PAY_CUTOFF_HOURS && h < CHARGE_BEFORE_HOURS)
    .sort((a, b) => b - a);
/** Payment problems the customer can still fix (Pay now) */
export const isUnpaid = (s?: PaymentStatus) => s === "failed" || s === "requires_action";

/**
 * Refund % for a cancellation `hours` before the start:
 * more than 24h → 100%; exactly 24h down to exactly 4h → 50%; less than 4h → 0%.
 */
export function refundPctFor(hours: number) {
  if (hours > POLICY.fullRefundHours) return 100;
  if (hours >= POLICY.noRefundHours) return POLICY.partialRefundPct;
  return 0;
}

/** Money is handled in whole pence to avoid rounding errors */
export const toPence = (pounds: number) => Math.round(pounds * 100);
export const fromPence = (pence: number) => pence / 100;

export type Settlement = {
  /** Hours from `now` until the start (UK time) */
  hours: number;
  pct: number;
  pricePence: number;
  /** Already collected before cancelling */
  chargedPence: number;
  /** To pay back to the customer */
  refundPence: number;
  /** Kept by Ginnara (cancellation fee) */
  feePence: number;
  /** Not charged yet, so only the fee is charged now (instead of charge-then-refund) */
  chargeNowPence: number;
  /** The card failed earlier, so the fee can't be collected automatically */
  feeUncollected: boolean;
  /** Payment status after the cancellation */
  paymentAfter: PaymentStatus;
  outcome: "free" | "refund" | "fee_charged" | "no_refund" | "fee_uncollected";
};

/**
 * What happens to the money if this booking is cancelled at `now`. Pure function — the server calls it
 * with the real booking; the browser never decides amounts.
 * Payment option B: the card is charged 24h before. So a booking cancelled early was never charged (free),
 * and a booking cancelled later was charged (refund 50% / 0%) — or, if the automatic charge hasn't run yet,
 * only the cancellation fee is charged.
 */
/** Money actually collected for this booking: the main payment, plus extra payments (added hours), minus refunds already given */
export function collectedPence(b: Booking) {
  const extra = (b.extraPayments ?? []).reduce((n, p) => n + p.amountPence, 0);
  const back = (b.refundedParts ?? []).reduce((n, p) => n + p.amountPence, 0);
  return Math.max(0, (b.payment?.amountPence ?? 0) + extra - back);
}

export function settle(b: Booking, opts: { now?: number; fullRefund?: boolean } = {}): Settlement {
  const now = opts.now ?? Date.now();
  const hours = (londonTime(b.date, b.time).getTime() - now) / 3_600_000;
  const pct = opts.fullRefund ? 100 : refundPctFor(hours);
  const pricePence = toPence(b.pricing.total);
  const status = b.paymentStatus ?? "authorised";
  const charged = status === "paid" ? Math.min(b.payment ? collectedPence(b) : pricePence, pricePence) : 0;
  const base = { hours, pct, pricePence, chargedPence: charged, chargeNowPence: 0, feeUncollected: false };

  if (charged > 0) {
    const refundPence = Math.round((charged * pct) / 100);
    const feePence = charged - refundPence;
    return { ...base, refundPence, feePence, paymentAfter: "paid", outcome: refundPence > 0 ? "refund" : "no_refund" };
  }
  const feePence = pricePence - Math.round((pricePence * pct) / 100);
  if (feePence === 0) return { ...base, refundPence: 0, feePence: 0, paymentAfter: "voided", outcome: "free" };
  if (status === "failed" || status === "requires_action") return { ...base, refundPence: 0, feePence, feeUncollected: true, paymentAfter: "failed", outcome: "fee_uncollected" };
  return { ...base, refundPence: 0, feePence, chargeNowPence: feePence, paymentAfter: "paid", outcome: "fee_charged" };
}

/** Short summary in pounds (kept for screens that show a quick estimate) */
export function cancellationTerms(b: Booking, now?: number) {
  const s = settle(b, { now });
  return { hours: s.hours, pct: s.pct, refund: fromPence(s.refundPence), fee: fromPence(s.feePence) };
}

export const canReschedule = (b: Booking) => isUpcoming(b) && hoursUntil(b) > POLICY.rescheduleHours;

