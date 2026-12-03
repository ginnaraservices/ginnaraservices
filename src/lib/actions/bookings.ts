"use server";

import type { Booking, BookingEvent, BookingSeries, Coupon, Customer, Location, Service, ServiceExtra, SiteSettings } from "@/types";
import { resolveCoverage } from "@/lib/coverage";
import { lookupPostcode } from "@/lib/postcodes";
import type { BookingDraft } from "@/lib/bookings";
import { currentUser, supabaseAdmin, STAFF_ROLES } from "@/lib/supabase/server";
import { applyChange, proBookings, readBooking, readHistory, readPro } from "@/lib/booking-change";
import { partnerChecks } from "@/lib/assign";
import { ALL_SLOTS, BOOKING_WINDOW_DAYS, slotBookable } from "@/lib/availability";
import { calculatePrice } from "@/lib/pricing";
import { canReschedule, hoursUntil, isUpcoming, POLICY, type Settlement } from "@/lib/policy";
import { cancelOne, cancelPlan, chargeDue, completeFinished, noticeToPartner, OTHER_ACCOUNT, previewOne, previewPlan, type Preview } from "@/lib/cancellation-server";
import { DEFAULT_SETTINGS } from "@/data/mock-settings";
import { uid } from "@/lib/utils";
import { emailBookingCreated, emailCancelled, emailPlanCancelled, emailRescheduled } from "@/lib/email/notify";
import { FREQ_NAME, plannedDate, toTemplate } from "@/lib/series";
import { readSeries, saveSeries, seriesVisits, topUpAll, topUpSeries, uniqueRef, updateActiveSeries } from "@/lib/series-server";

type Fail = { ok: false; error: string };
const fail = (error: string): Fail => ({ ok: false, error });

async function all<T>(table: string): Promise<T[]> {
  const { data, error } = await supabaseAdmin().from(table).select("data");
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => r.data as T);
}

async function one<T>(table: string, id: string): Promise<T | null> {
  const { data } = await supabaseAdmin().from(table).select("data").eq("id", id).maybeSingle();
  return (data?.data as T) ?? null;
}

async function save(table: string, id: string, data: unknown) {
  const { error } = await supabaseAdmin().from(table).upsert({ id, data });
  if (error) throw new Error(error.message);
}

async function notifyAdmins(title: string, body: string, type: "booking" | "customer" | "pro" = "booking") {
  const id = uid("ntf");
  await supabaseAdmin().from("notifications").insert({ id, data: { id, type, title, body, createdAt: new Date().toISOString(), read: false, section: type === "booking" ? "bookings" : type === "pro" ? "pros" : "customers" } });
}


const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^\d{2}:\d{2}$/;


/** Create a booking. The price is always recalculated here from the live prices — never trusted from the browser. */
export async function createBookingAction(draft: BookingDraft): Promise<{ ok: true; booking: Booking } | Fail> {
  try {
    const user = await currentUser();
    if (!user) return fail("Please sign in to book.");
    if (user.role !== "customer") return fail("Please book with a customer account.");

    const [services, extras, locations, coupons, settingsRow, customer] = await Promise.all([
      all<Service>("services"),
      all<ServiceExtra>("extras"),
      all<Location>("locations"),
      all<Coupon>("coupons"),
      one<SiteSettings>("site_config", "settings"),
      one<Customer>("customers", user.id),
    ]);
    const settings = { ...DEFAULT_SETTINGS, ...settingsRow };
    if (!customer) return fail("We couldn't find your customer profile. Please sign out and in again.");
    if (customer.status === "suspended") return fail("This account has been suspended. Please contact support.");
    if (!customer.phone?.trim()) return fail("Please add your phone number in My account → Personal info before booking.");

    const service = services.find((s) => s.slug === draft.serviceSlug && s.active && s.bookingMode !== "quote");
    if (!service || !draft.options) return fail("This service can't be booked online.");

    const o = draft.options;
    const pkg = service.packages?.length ? service.packages.find((p) => p.id === o.packageId) : undefined;
    if (service.packages?.length && !pkg) return fail("Choose your property size.");
    const hours = pkg ? pkg.hours : Number(o.hours);
    if (!pkg && !(hours >= service.minHours && hours <= 12)) return fail(`Choose at least ${service.minHours} hours.`);
    const options = {
      ...o,
      hours,
      frequency: service.allowsFrequency ? o.frequency : "once",
      extras: o.extras.filter((id) => service.extras.includes(id)),
    } as typeof o;

    if (!DATE.test(draft.date) || !TIME.test(draft.time)) return fail("Choose a date and time.");
    const minNotice = POLICY.minNoticeHours;
    if (hoursUntil({ date: draft.date, time: draft.time }) < minNotice) return fail(`Bookings must start at least ${minNotice} hours from now. Please choose a later time.`);

    const coverage = resolveCoverage(draft.address.postcode, locations, await lookupPostcode(draft.address.postcode));
    if (coverage.kind !== "covered") return fail(coverage.message);
    if (service.kind === "cleaning" && !draft.equipmentConfirmed) return fail("Please confirm you'll provide a vacuum cleaner and mop.");
    if (draft.forWhom === "loved" && (!draft.recipient.name.trim() || !draft.recipient.phone.trim())) return fail("Add the name and phone of the person you're booking for.");

    const pricing = calculatePrice(service, options, settings, { code: draft.couponCode, coupons }, extras);

    const ref = await uniqueRef();
    const repeat = options.frequency !== "once";
    const seriesId = repeat ? `ser-${ref}` : undefined;

    const booking: Booking = {
      ref,
      serviceId: service.id,
      serviceName: service.name,
      options,
      address: { street: draft.address.street, city: draft.address.city, postcode: draft.address.postcode.toUpperCase(), unit: draft.address.unit },
      date: draft.date,
      time: draft.time,
      // Other times the customer can do on that day — the admin may assign the partner at any of them
      altTimes: [...new Set(draft.altTimes ?? [])].filter((t) => TIME.test(t) && t !== draft.time && hoursUntil({ date: draft.date, time: t }) >= minNotice).sort().slice(0, 12),
      customer: { name: customer.name, email: customer.email, phone: customer.phone },
      forWhom: draft.forWhom,
      recipient: draft.forWhom === "loved" ? { name: draft.recipient.name.trim(), phone: draft.recipient.phone.trim() } : undefined,
      notes: String(draft.notes ?? "").slice(0, 500),
      accessNotes: String(draft.accessNotes ?? "").slice(0, 500),
      parking: !!draft.parking,
      paymentMethod: draft.payment || undefined,
      equipmentConfirmed: service.kind === "cleaning" ? true : undefined,
      pricing,
      status: "pending",
      customerId: user.id,
      series: repeat ? { id: seriesId!, index: 0, frequency: options.frequency } : undefined,
      createdAt: new Date().toISOString(),
    };
    await save("bookings", ref, booking);

    // Repeat booking: every visit is its own booking, so each one can be moved or cancelled on its own
    let visits = 1;
    if (repeat) {
      const series: BookingSeries = {
        id: seriesId!,
        customerId: user.id,
        frequency: options.frequency as BookingSeries["frequency"],
        anchorDate: booking.date,
        anchorIndex: 0,
        time: booking.time,
        lastIndex: 0,
        active: true,
        // Later visits pay the regular price — a discount code only applies to the first visit
        template: { ...toTemplate(booking), pricing: calculatePrice(service, options, settings, undefined, extras) },
        createdAt: booking.createdAt,
      };
      await saveSeries(series);
      visits += (await topUpSeries(series)).length;
    }

    if (pricing.couponCode) {
      const c = coupons.find((x) => x.code === pricing.couponCode);
      if (c) await save("coupons", c.id, { ...c, uses: c.uses + 1 });
    }
    await notifyAdmins(
      "New booking",
      repeat
        ? `${booking.customer.name} booked ${booking.serviceName} (${FREQ_NAME[options.frequency as BookingSeries["frequency"]].toLowerCase()}) starting ${booking.date} at ${booking.time} (${ref}) — ${visits} visits created, each needs a partner.`
        : `${booking.customer.name} booked ${booking.serviceName} for ${booking.date} at ${booking.time} (${ref}).`,
    );
    emailBookingCreated(booking, visits);
    return { ok: true, booking };
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Something went wrong. Please try again.");
  }
}

const money = (pence: number) => `£${(pence / 100).toFixed(2)}`;

function outcomeText(s: Settlement) {
  switch (s.outcome) {
    case "free":
      return "free cancellation, nothing charged";
    case "refund":
      return `${s.pct}% refund (${money(s.refundPence)}) pending${s.feePence ? `, fee ${money(s.feePence)} kept` : ""}`;
    case "fee_charged":
      return `${100 - s.pct}% cancellation fee ${money(s.feePence)} charged`;
    case "no_refund":
      return `no refund, ${money(s.feePence)} kept`;
    case "fee_uncollected":
      return `fee ${money(s.feePence)} owed but the card had failed — not collected`;
  }
}

async function customerActor() {
  const user = await currentUser();
  if (!user) return null;
  const { data } = await supabaseAdmin().from("customers").select("data").eq("id", user.id).maybeSingle();
  const name = (data?.data as Customer | undefined)?.name ?? user.email;
  return { user, actor: { id: user.id, role: "customer" as const, name } };
}

/** What cancelling this booking would cost / refund right now — calculated on the server, nothing is changed */
export async function cancelPreviewAction(ref: string): Promise<{ ok: true; preview: Preview } | Fail> {
  try {
    const me = await customerActor();
    if (!me) return fail("Please sign in again.");
    const r = await previewOne(ref, { customerId: me.user.id });
    return r.ok ? r : fail(r.message);
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Something went wrong. Please try again.");
  }
}

/**
 * Customer cancels ONE booking: a one-off booking, or a single visit of a weekly/fortnightly plan
 * (the plan stays active). The refund is decided on the server; double clicks can't cancel or refund twice.
 */
export async function cancelBookingAction(ref: string, reason = ""): Promise<{ ok: true; booking: Booking; preview: Preview } | Fail> {
  try {
    const me = await customerActor();
    if (!me) return fail("Please sign in again.");
    const r = await cancelOne(ref, me.actor, { reason, customerId: me.user.id });
    if (!r.ok) return fail(r.message);
    const b = r.booking;
    await notifyAdmins(
      "Booking cancelled by customer",
      `${me.actor.name} cancelled ${ref}${b.series ? ` (one visit of their ${FREQ_NAME[b.series.frequency as BookingSeries["frequency"]].toLowerCase()} plan — the plan continues)` : ""}, ${Math.max(0, Math.floor(r.settlement.hours))}h before start: ${outcomeText(r.settlement)}.${reason ? ` Reason: “${reason.slice(0, 200)}”.` : ""}`,
    );
    emailCancelled(b);
    return { ok: true, booking: b, preview: (await previewFromBooking(b, r.settlement)) };
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Something went wrong. Please try again.");
  }
}

async function previewFromBooking(b: Booking, s: Settlement): Promise<Preview> {
  return {
    ref: b.ref,
    serviceName: b.serviceName,
    date: b.date,
    time: b.time,
    hours: Math.round(s.hours * 100) / 100,
    status: b.status,
    paymentStatus: b.paymentStatus ?? "authorised",
    seriesId: b.series?.id,
    visit: b.series ? b.series.index + 1 : undefined,
    hasPartner: false,
    pct: s.pct,
    pricePence: s.pricePence,
    chargedPence: s.chargedPence,
    refundPence: s.refundPence,
    feePence: s.feePence,
    chargeNowPence: s.chargeNowPence,
    feeUncollected: s.feeUncollected,
    outcome: s.outcome,
  };
}

/** The signed-in customer's weekly / fortnightly plans */
export async function mySeriesAction(): Promise<BookingSeries[]> {
  const user = await currentUser();
  if (!user) return [];
  const { data } = await supabaseAdmin().from("booking_series").select("data").eq("customer_id", user.id);
  return (data ?? []).map((r) => r.data as BookingSeries);
}

/** Preview of cancelling a whole plan: every upcoming visit with its own refund / fee */
export async function planCancelPreviewAction(seriesId: string) {
  const me = await customerActor();
  if (!me) return { ok: false as const, error: "Please sign in again." };
  const r = await previewPlan(seriesId, { customerId: me.user.id });
  if (!r.ok) return { ok: false as const, error: r.message };
  if (!r.series.active) return { ok: false as const, error: "This plan has already been cancelled." };
  return { ok: true as const, rows: r.rows, totals: r.totals, completed: r.completed, alreadyCancelled: r.alreadyCancelled, frequency: r.series.frequency };
}

/** Customer stops their whole weekly / fortnightly plan */
export async function cancelPlanAction(seriesId: string, reason = ""): Promise<{ ok: true; bookings: Booking[]; refundPence: number; problems: string[] } | Fail> {
  try {
    const me = await customerActor();
    if (!me) return fail("Please sign in again.");
    const r = await cancelPlan(seriesId, me.actor, { reason, customerId: me.user.id });
    if (!r.ok) return fail(r.message);
    const refundPence = r.cancelled.reduce((t, c) => t + c.settlement.refundPence, 0);
    const fees = r.cancelled.reduce((t, c) => t + c.settlement.feePence, 0);
    if (r.wasActive || r.cancelled.length) {
      await notifyAdmins(
        "Repeat plan cancelled by customer",
        `${me.actor.name} cancelled their ${FREQ_NAME[r.series.frequency].toLowerCase()} plan (${seriesId}): ${r.cancelled.length} upcoming visit(s) cancelled. Refunds pending ${money(refundPence)}, fees ${money(fees)}.${r.problems.length ? ` Problems: ${r.problems.join("; ")}` : ""}${reason ? ` Reason: “${reason.slice(0, 200)}”.` : ""}`,
      );
    }
    if (r.wasActive || r.cancelled.length) emailPlanCancelled(r.series, r.cancelled.map((c) => c.booking), undefined, r.problems);
    return { ok: true, bookings: r.cancelled.map((c) => c.booking), refundPence, problems: r.problems };
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Something went wrong. Please try again.");
  }
}

type Outcome = "retained" | "removed" | "none";

/**
 * Move one booking/visit to a new date & time. The assigned partner is checked on the server against
 * their real jobs: kept if free, otherwise released to the admin's "Needs partner" queue.
 * Booking + history are saved in one locked database step.
 */
async function moveVisit(row: { booking: Booking; updatedAt: string }, date: string, time: string, why: string, actor: { id: string; name: string }) {
  const b = row.booking;
  const moved: Booking = {
    ...b,
    date,
    time,
    altTimes: [],
    requestedTimes: [time],
    rescheduledAt: new Date().toISOString(),
    rescheduledFrom: { date: b.date, time: b.time },
    rescheduleCount: (b.rescheduleCount ?? 0) + 1,
    lastRescheduleReason: why || undefined,
  };
  const released: Booking = { ...moved, proId: undefined, assignedAt: undefined };

  let keep = false;
  let issues: string[] = [];
  if (b.proId) {
    const pro = await readPro(b.proId);
    if (pro) {
      const c = partnerChecks(pro, moved, time, await proBookings(pro.id));
      issues = [...c.hard, ...c.soft];
      keep = issues.length === 0;
    } else issues = ["Partner no longer exists"];
  }
  const event = (outcome: Outcome) => ({
    kind: "rescheduled" as const,
    prevDate: b.date,
    prevTime: b.time,
    newDate: date,
    newTime: time,
    prevProId: b.proId,
    newProId: outcome === "retained" ? b.proId : undefined,
    partnerOutcome: outcome,
    reason: why || undefined,
    actorId: actor.id,
    actorRole: "customer",
    actorName: actor.name,
  });

  let outcome: Outcome = b.proId ? (keep ? "retained" : "removed") : "none";
  let booking = keep ? moved : released;
  let res = await applyChange(b.ref, row.updatedAt, booking, event(outcome));
  if (!res.ok && res.code === "partner_busy") {
    // Someone else booked the partner at the same moment — release them instead
    outcome = "removed";
    issues = ["Partner became busy at the new time"];
    booking = released;
    res = await applyChange(b.ref, row.updatedAt, booking, event(outcome));
  }
  if (!res.ok) return { ok: false as const, error: res.message };
  if (outcome === "removed" && b.proId)
    await noticeToPartner(b.proId, "Job moved — you've been released", `${b.serviceName} ${b.ref} moved from ${b.date} ${b.time} to ${date} ${time}, when you're not free. It's no longer in your schedule.`, b.ref);
  return { ok: true as const, booking, outcome, issues };
}

/**
 * Customer reschedule — only MORE than 24 hours before the current start, to any time 24h+ ahead.
 * For a repeat booking, scope "one" moves only this visit; "future" moves this visit and every later one
 * (the repeat continues from the new day and time).
 */
export async function rescheduleBookingAction(
  ref: string,
  date: string,
  time: string,
  reason = "",
  scope: "one" | "future" = "one",
): Promise<{ ok: true; booking: Booking; bookings: Booking[]; partner: Outcome; moved: number } | Fail> {
  try {
    const user = await currentUser();
    if (!user) return fail("Please sign in again.");
    const row = await readBooking(ref);
    if (!row) return fail("Booking not found.");
    if (row.booking.customerId !== user.id) return fail(OTHER_ACCOUNT);
    const b = row.booking;
    if (b.status !== "pending" && b.status !== "confirmed") return fail(`This booking is ${b.status} and can't be rescheduled.`);
    if (!canReschedule(b)) return fail(`Bookings can only be rescheduled more than ${POLICY.rescheduleHours} hours before the start time. Please contact support.`);
    if (!DATE.test(date) || !TIME.test(time) || !ALL_SLOTS.includes(time)) return fail("Choose a new date and time.");
    if (!slotBookable(date, time)) return fail(`The new time must be at least ${POLICY.minNoticeHours} hours from now and within the next ${BOOKING_WINDOW_DAYS} days.`);
    if (date === b.date && time === b.time) return fail("Choose a different date or time.");
    const why = String(reason ?? "").trim().slice(0, 300);
    const actor = { id: user.id, name: b.customer.name };
    const where = `from ${b.date} ${b.time} to ${date} ${time}`;
    const why2 = why ? ` Reason: “${why}”.` : "";

    if (scope === "future" && b.series) {
      const series = await readSeries(b.series.id);
      if (!series) return fail("This repeat booking couldn't be found. Please contact support.");
      const next: BookingSeries = { ...series, anchorDate: date, anchorIndex: b.series.index, time };
      if (!series.active || !(await updateActiveSeries(next))) return fail("This repeat plan has been cancelled, so it can't be moved.");
      const visits = (await seriesVisits(series.id)).filter((v) => v.booking.series!.index >= b.series!.index && isUpcoming(v.booking));
      const done: Booking[] = [];
      let kept = 0;
      let released = 0;
      for (const v of visits) {
        const nd = plannedDate(next, v.booking.series!.index);
        if (nd === v.booking.date && time === v.booking.time) {
          done.push(v.booking);
          continue;
        }
        const r = await moveVisit(v, nd, time, why, actor);
        if (!r.ok) return fail(`${done.length} visit(s) were moved, then: ${r.error}`);
        done.push(r.booking);
        if (r.outcome === "retained") kept++;
        if (r.outcome === "removed") released++;
      }
      const day = new Date(`${date}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", timeZone: "UTC" });
      await notifyAdmins(
        released ? "Repeat booking moved — visits need a partner" : "Repeat booking moved",
        `${b.customer.name} moved ${ref} and all later visits (${done.length} in total) ${where}; the repeat is now ${day}s at ${time}. ${kept ? `Partner kept on ${kept} visit(s). ` : ""}${released ? `${released} visit(s) need a partner.` : ""}${why2}`,
      );
      const first = done.find((x) => x.ref === ref) ?? done[0];
      emailRescheduled(first, { date: b.date, time: b.time }, released ? "removed" : kept ? "retained" : "none", done.length, released ? `${released} visit(s) need a cleaner` : undefined);
      return { ok: true, booking: first, bookings: done, partner: released ? "removed" : kept ? "retained" : "none", moved: done.length };
    }

    const r = await moveVisit(row, date, time, why, actor);
    if (!r.ok) return fail(r.error);
    const what = `${b.customer.name} moved ${ref}${b.series ? " (one visit of a repeat booking)" : ""} ${where}`;
    if (r.outcome === "retained") await notifyAdmins("Booking rescheduled — partner kept", `${what}. The same partner is free and stays assigned.${why2}`);
    else if (r.outcome === "removed") await notifyAdmins("Rescheduled booking needs a partner", `${what}. The previous partner was released (${r.issues.join("; ")}) — please assign a partner.${why2}`);
    else await notifyAdmins("Booking rescheduled", `${what}. It is still waiting for a partner.${why2}`);
    emailRescheduled(r.booking, { date: b.date, time: b.time }, r.outcome, 1, r.issues.join("; "));
    return { ok: true, booking: r.booking, bookings: [r.booking], partner: r.outcome, moved: 1 };
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Something went wrong. Please try again.");
  }
}

/** Create any missing upcoming visits of the signed-in customer's repeat bookings */
export async function topUpMySeriesAction(): Promise<number> {
  try {
    const user = await currentUser();
    if (!user || user.role !== "customer") return 0;
    const n = await topUpAll(user.id);
    await chargeDue({ customerId: user.id });
    await completeFinished({ customerId: user.id });
    return n;
  } catch {
    return 0;
  }
}

/** Change history of one booking — for its customer or staff */
export async function bookingHistoryAction(ref: string): Promise<BookingEvent[]> {
  const user = await currentUser();
  if (!user) return [];
  if (!STAFF_ROLES.includes(user.role)) {
    const row = await readBooking(ref);
    if (!row || row.booking.customerId !== user.id) return [];
  }
  const events = await readHistory(ref);
  // Customers don't see internal partner ids
  return STAFF_ROLES.includes(user.role) ? events : events.map((e) => ({ ...e, prevProId: undefined, newProId: undefined, actorId: undefined }));
}

/** Help centre "Find my booking": reference + the email it was booked with. */
export async function findBookingAction(ref: string, email: string): Promise<Booking | null> {
  if (!/^GN-[A-Z0-9]{6}$/i.test(ref.trim()) || !email.includes("@")) return null;
  const b = await one<Booking>("bookings", ref.trim().toUpperCase());
  return b && b.customer.email.toLowerCase() === email.trim().toLowerCase() ? b : null;
}

/** Look up one discount code for the booking form (the full coupon list stays private). */
export async function checkCouponAction(code: string): Promise<Coupon | null> {
  const clean = code.trim().toUpperCase();
  if (!clean || clean.length > 30) return null;
  const coupons = await all<Coupon>("coupons");
  return coupons.find((c) => c.code.toUpperCase() === clean) ?? null;
}
