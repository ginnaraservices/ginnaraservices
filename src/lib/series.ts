import type { Booking, BookingSeries, Frequency } from "@/types";
import { addDays, fromISODate, toISODate } from "./utils";

/** Days between visits */
export const GAP_DAYS: Record<Exclude<Frequency, "once">, number> = { weekly: 7, fortnightly: 14, monthly: 28 };
/** Visits are created this far ahead and topped up automatically */
export const HORIZON_DAYS = 56;

export const FREQ_NAME: Record<Exclude<Frequency, "once">, string> = { weekly: "Weekly", fortnightly: "Every 2 weeks", monthly: "Monthly" };

/** The planned date of visit number `index` */
export const plannedDate = (s: Pick<BookingSeries, "anchorDate" | "anchorIndex" | "frequency">, index: number) =>
  toISODate(addDays(fromISODate(s.anchorDate), (index - s.anchorIndex) * GAP_DAYS[s.frequency]));

/** Fields that belong to one visit only and are never copied to new visits */
const VISIT_ONLY = ["ref", "date", "time", "status", "proId", "assignedAt", "series", "createdAt", "altTimes", "requestedTimes", "rescheduledAt", "rescheduledFrom", "rescheduleCount", "lastRescheduleReason", "cancelledAt", "refundPct", "refundAmount", "cancellationFee", "refundedAt", "paymentStatus", "payment", "refund", "cancellation", "declinedBy"];
export const toTemplate = (b: Booking) => Object.fromEntries(Object.entries(b).filter(([k]) => !VISIT_ONLY.includes(k))) as BookingSeries["template"];

/** "Weekly · visit 3" for a visit of a repeat booking */
export const seriesLabel = (b: Pick<Booking, "series">) => (b.series && b.series.frequency !== "once" ? `${FREQ_NAME[b.series.frequency]} · visit ${b.series.index + 1}` : "");
