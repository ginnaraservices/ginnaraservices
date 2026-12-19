import type { Booking, BookingOptions } from "@/types";
import { upsertLocal } from "./storage";
import { cancelBookingAction, cancelPlanAction, createBookingAction, findBookingAction, rescheduleBookingAction } from "./actions/bookings";

export { POLICY, POLICY_LINES, cancellationTerms, canReschedule, hoursUntil, isUpcoming, londonTime } from "./policy";

export interface BookingDraft {
  serviceSlug: string;
  fullAddress: string;
  address: { postcode: string; street: string; city: string; unit: string };
  options: BookingOptions | null;
  date: string;
  time: string;
  altTimes: string[];
  /** 2–3 times a week: the other cleaning days of the first week, each with its own start time */
  extraDays: { date: string; time: string }[];
  forWhom: "me" | "loved";
  customer: { name: string; email: string; phone: string };
  recipient: { name: string; phone: string };
  notes: string;
  accessNotes: string;
  parking: boolean;
  payment: "" | "card" | "paypal";
  couponCode: string;
  /** "I'll provide a vacuum cleaner and mop" — required for cleaning bookings */
  equipmentConfirmed: boolean;
}

export const emptyDraft = (): BookingDraft => ({
  serviceSlug: "",
  fullAddress: "",
  address: { postcode: "", street: "", city: "", unit: "" },
  options: null,
  date: "",
  time: "",
  altTimes: [],
  extraDays: [],
  forWhom: "me",
  customer: { name: "", email: "", phone: "" },
  recipient: { name: "", phone: "" },
  notes: "",
  accessNotes: "",
  parking: false,
  payment: "",
  couponCode: "",
  equipmentConfirmed: false,
});

/* ---------- In-progress draft (sessionStorage, survives a sign-in round trip) ---------- */
const DRAFT_KEY = "ginnara:v4:booking-draft";

export function saveDraft(draft: BookingDraft, step: string) {
  try {
    window.sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ draft, step }));
  } catch {
    /* storage unavailable — draft simply isn't restored */
  }
}

export function loadDraft(): { draft: BookingDraft; step: string } | null {
  try {
    const raw = window.sessionStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.draft || typeof parsed.step !== "string") return null;
    return { draft: { ...emptyDraft(), ...parsed.draft }, step: parsed.step };
  } catch {
    return null;
  }
}

export function clearDraft() {
  try {
    window.sessionStorage.removeItem(DRAFT_KEY);
  } catch {
    /* ignore */
  }
}

/** Create the booking on the server (price, coverage and rules are checked there). */
export async function createBooking(draft: BookingDraft): Promise<Booking> {
  const res = await createBookingAction(draft);
  if (!res.ok) throw new Error(res.error);
  upsertLocal("bookings", res.booking);
  return res.booking;
}

export async function findBooking(ref: string, email: string) {
  return findBookingAction(ref, email);
}

/** Customer cancellation: the server applies the refund policy and records it on the booking */
export async function cancelBooking(ref: string, reason = "") {
  const res = await cancelBookingAction(ref, reason);
  if (!res.ok) throw new Error(res.error);
  upsertLocal("bookings", res.booking);
  return res.preview;
}

/** Customer stops a whole weekly / fortnightly plan (every upcoming visit is cancelled, each with its own refund) */
export async function cancelPlan(seriesId: string, reason = "") {
  const res = await cancelPlanAction(seriesId, reason);
  if (!res.ok) throw new Error(res.error);
  res.bookings.forEach((b) => upsertLocal("bookings", b));
  return res;
}

/** Customer reschedule: only allowed up to POLICY.rescheduleHours before the current start (checked on the server).
 *  For a repeat booking, scope "one" moves only this visit; "future" moves this and every later visit. */
export async function rescheduleBooking(ref: string, date: string, time: string, reason = "", scope: "one" | "future" = "one") {
  const res = await rescheduleBookingAction(ref, date, time, reason, scope);
  if (!res.ok) return { ok: false as const, error: res.error };
  res.bookings.forEach((b) => upsertLocal("bookings", b));
  return { ok: true as const, partner: res.partner, moved: res.moved };
}


export const formatHours = (h: number) => `${Math.floor(h)}h${h % 1 ? "30" : ""}`;
