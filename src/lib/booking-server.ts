import "server-only";
import type { Booking, BookingSeries, Coupon, Customer, Location, Service, ServiceExtra, SiteSettings } from "@/types";
import { resolveCoverage } from "@/lib/coverage";
import { lookupPostcode } from "@/lib/postcodes";
import type { BookingDraft } from "@/lib/bookings";
import { supabaseAdmin } from "@/lib/supabase/server";
import { applyChange, proBookings, readPro } from "@/lib/booking-change";
import { partnerChecks } from "@/lib/assign";
import { ALL_SLOTS } from "@/lib/availability";
import { calculatePrice } from "@/lib/pricing";
import { CHARGE_BEFORE_HOURS, hoursUntil, isUnpaid, isUpcoming, POLICY, toPence } from "@/lib/policy";
import { chargeBooking, savedCard, type CardInfo } from "@/lib/payments-server";
import { stripeOn } from "@/lib/stripe";
import { noticeToPartner, notifyAdmins } from "@/lib/cancellation-server";
import { DEFAULT_SETTINGS } from "@/data/mock-settings";
import { emailRescheduled } from "@/lib/email/notify";
import { plannedDate, toTemplate } from "@/lib/series";
import { readSeries, saveSeries, seriesVisits, topUpSeries, uniqueRef, updateActiveSeries } from "@/lib/series-server";

type Fail = { ok: false; error: string };
const fail = (error: string): Fail => ({ ok: false, error });

export async function all<T>(table: string): Promise<T[]> {
  const { data, error } = await supabaseAdmin().from(table).select("data");
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => r.data as T);
}

export async function one<T>(table: string, id: string): Promise<T | null> {
  const { data } = await supabaseAdmin().from(table).select("data").eq("id", id).maybeSingle();
  return (data?.data as T) ?? null;
}

async function save(table: string, id: string, data: unknown) {
  const { error } = await supabaseAdmin().from(table).upsert({ id, data });
  if (error) throw new Error(error.message);
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^\d{2}:\d{2}$/;

/**
 * Create a booking for a customer. The price is always recalculated here from the live prices — never trusted
 * from the browser. `byStaff`: taken by phone in the admin panel, so the 24h notice rule doesn't apply.
 */
/** The first payment, already taken at checkout (checkout-server.ts) */
export type PaidCheckout = { intentId: string; amountPence: number; cardLabel?: string; consent: { at: string; text: string } };

export async function createBookingFor(
  customerId: string,
  draft: BookingDraft,
  byStaff = false,
  opts: {
    /** Card payments: the customer has paid the first visit at checkout */
    paid?: PaidCheckout;
    /** Only check everything and work out the price — nothing is saved */
    dryRun?: boolean;
  } = {},
): Promise<{ ok: true; booking: Booking; visits: number } | Fail> {
  try {
    const [services, extras, locations, coupons, settingsRow, customer] = await Promise.all([all<Service>("services"), all<ServiceExtra>("extras"), all<Location>("locations"), all<Coupon>("coupons"), one<SiteSettings>("site_config", "settings"), one<Customer>("customers", customerId)]);
    const settings = { ...DEFAULT_SETTINGS, ...settingsRow };
    if (!customer) return fail(byStaff ? "Customer not found." : "We couldn't find your customer profile. Please sign out and in again.");
    if (customer.status === "suspended") return fail(byStaff ? "This customer is suspended. Reactivate them first." : "This account has been suspended. Please contact support.");
    if (!customer.phone?.trim()) return fail(byStaff ? "Add this customer's phone number first (Customers → Edit)." : "Please add your phone number in My account → Personal info before booking.");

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
    // 2 or 3 times a week: weekly plans only
    options.perWeek = options.frequency === "weekly" && (o.perWeek === 2 || o.perWeek === 3) ? o.perWeek : undefined;
    if (!options.perWeek) delete options.perWeek;

    if (!DATE.test(draft.date) || !TIME.test(draft.time)) return fail("Choose a date and time.");
    // Card payments: customers pay the first visit at checkout. A paid checkout was checked moments ago, so only "still in the future" matters now.
    if (stripeOn() && !byStaff && !opts.paid && !opts.dryRun) return fail("Please pay for your first cleaning to complete the booking.");
    const minNotice = byStaff || opts.paid ? 0 : POLICY.minNoticeHours;
    const ahead = hoursUntil({ date: draft.date, time: draft.time });
    if (!(ahead > 0 && ahead >= minNotice)) return fail(byStaff ? "Choose a time in the future." : `Bookings must start at least ${minNotice} hours from now. Please choose a later time.`);

    // 2–3 times a week: the other days of the first week, each a different day after the first cleaning
    const perWeek = options.perWeek ?? 1;
    const extraDays = perWeek > 1 ? (Array.isArray(draft.extraDays) ? draft.extraDays : []) : [];
    if (perWeek > 1) {
      const gaps = extraDays.map((d) => (DATE.test(String(d?.date)) ? Math.round((Date.parse(`${d.date}T12:00:00Z`) - Date.parse(`${draft.date}T12:00:00Z`)) / 86_400_000) : NaN));
      if (extraDays.length !== perWeek - 1 || new Set(gaps).size !== gaps.length || !gaps.every((g) => g >= 1 && g <= 6)) return fail(`Choose ${perWeek} different days in the same week for your cleanings.`);
      for (const d of extraDays) {
        if (!TIME.test(String(d.time)) || !ALL_SLOTS.includes(d.time)) return fail("Choose a start time for each of your cleaning days.");
        if (hoursUntil({ date: d.date, time: d.time }) < minNotice) return fail(`Bookings must start at least ${minNotice} hours from now. Please choose a later time.`);
      }
    }

    const coverage = resolveCoverage(draft.address.postcode, locations, await lookupPostcode(draft.address.postcode));
    if (coverage.kind !== "covered") return fail(coverage.message);
    if (service.kind === "cleaning" && !draft.equipmentConfirmed) return fail(byStaff ? "Confirm the customer will provide a vacuum cleaner and mop." : "Please confirm you'll provide a vacuum cleaner and mop.");
    if (draft.forWhom === "loved" && (!draft.recipient.name.trim() || !draft.recipient.phone.trim())) return fail("Add the name and phone of the person you're booking for.");

    const pricing = calculatePrice(service, options, settings, { code: draft.couponCode, coupons }, extras);

    // Card payments: the first visit is paid now; later visits are charged to the saved card 24h before each one
    const cards = stripeOn();
    let card: Pick<CardInfo, "label"> | null = null;
    if (cards && opts.paid) {
      if (toPence(pricing.total) !== opts.paid.amountPence) return fail("The price changed while you were paying, so your payment will be refunded. Please book again.");
      card = opts.paid.cardLabel ? { label: opts.paid.cardLabel } : null;
    } else if (cards && byStaff) card = await savedCard(customerId);

    const ref = await uniqueRef();
    const repeat = options.frequency !== "once";
    const seriesId = repeat ? `ser-${ref}` : undefined;
    const dayName = (date: string, time: string) => `${new Date(`${date}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", timeZone: "UTC" })} ${time}`;
    const group = perWeek > 1 ? { groupId: seriesId!, perWeek } : {};

    const booking: Booking = {
      ref,
      serviceId: service.id,
      serviceName: service.name,
      options,
      address: { street: draft.address.street, city: draft.address.city, postcode: draft.address.postcode.toUpperCase(), unit: draft.address.unit },
      date: draft.date,
      time: draft.time,
      // Other times the customer can do on that day — the admin may assign the partner at any of them
      altTimes: [...new Set(draft.altTimes ?? [])]
        .filter((t) => TIME.test(t) && t !== draft.time && hoursUntil({ date: draft.date, time: t }) >= minNotice)
        .sort()
        .slice(0, 12),
      customer: { name: customer.name, email: customer.email, phone: customer.phone },
      forWhom: draft.forWhom,
      recipient: draft.forWhom === "loved" ? { name: draft.recipient.name.trim(), phone: draft.recipient.phone.trim() } : undefined,
      notes: String(draft.notes ?? "").slice(0, 500),
      accessNotes: String(draft.accessNotes ?? "").slice(0, 500),
      parking: !!draft.parking,
      paymentMethod: cards ? "card" : draft.payment || undefined,
      ...(cards ? { billing: "stripe" as const, card: card?.label, cardMissing: card || opts.paid ? undefined : true } : {}),
      ...(opts.paid
        ? {
            paymentStatus: "paid" as const,
            payment: { amountPence: opts.paid.amountPence, chargedAt: new Date().toISOString(), provider: "stripe" as const, intentId: opts.paid.intentId, kind: "initial" as const, attempt: 0, tries: 0 },
            consent: opts.paid.consent,
          }
        : {}),
      equipmentConfirmed: service.kind === "cleaning" ? true : undefined,
      pricing,
      status: "pending",
      customerId,
      series: repeat ? { id: seriesId!, index: 0, frequency: options.frequency, ...group, ...(perWeek > 1 ? { days: [dayName(draft.date, draft.time), ...extraDays.map((d) => dayName(d.date, d.time))] } : {}) } : undefined,
      createdAt: new Date().toISOString(),
    };
    if (opts.dryRun) return { ok: true, booking, visits: 0 };
    await save("bookings", ref, booking);

    // Repeat booking: every visit is its own booking, so each one can be moved or cancelled on its own
    let visits = 1;
    if (repeat) {
      const series: BookingSeries = {
        id: seriesId!,
        customerId,
        frequency: options.frequency as BookingSeries["frequency"],
        anchorDate: booking.date,
        anchorIndex: 0,
        time: booking.time,
        lastIndex: 0,
        active: true,
        // Later visits pay the regular price — a discount code only applies to the first visit
        template: { ...toTemplate(booking), pricing: calculatePrice(service, options, settings, undefined, extras) },
        createdAt: booking.createdAt,
        ...group,
      };
      await saveSeries(series);
      visits += (await topUpSeries(series)).length;
      // 2–3 times a week: one more weekly plan per extra day, linked to the first. Their first cleanings are
      // charged automatically 24h before, like every later cleaning (only the very first cleaning is paid now).
      for (const [i, d] of extraDays.entries()) {
        const sibling: BookingSeries = {
          ...series,
          id: `${seriesId}-${i + 2}`,
          anchorDate: d.date,
          anchorIndex: 0,
          time: d.time,
          lastIndex: -1,
        };
        await saveSeries(sibling);
        visits += (await topUpSeries(sibling)).length;
      }
    }

    if (pricing.couponCode) {
      const c = coupons.find((x) => x.code === pricing.couponCode);
      if (c) await save("coupons", c.id, { ...c, uses: c.uses + 1 });
    }
    // Phone booking with a saved card: the first visit is paid straight away, like an online booking
    if (byStaff && card) {
      await chargeBooking(ref, { kind: "initial" });
      return { ok: true, booking: (await one<Booking>("bookings", ref)) ?? booking, visits };
    }
    return { ok: true, booking, visits };
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Something went wrong. Please try again.");
  }
}

export type Outcome = "retained" | "removed" | "none";

export type Mover = { id: string; role: string; name: string };

/**
 * Move one booking/visit to a new date & time. The assigned partner is checked on the server against
 * their real jobs: kept if free, otherwise released to the admin's "Needs a cleaner" list.
 * Booking + history are saved in one locked database step.
 */
async function moveVisit(row: { booking: Booking; updatedAt: string }, date: string, time: string, why: string, actor: Mover) {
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
    // An unpaid visit moved further away gets a fresh payment cycle: charged again 24h before the NEW time
    ...(b.billing === "stripe" && isUnpaid(b.paymentStatus) && hoursUntil({ date, time }) > CHARGE_BEFORE_HOURS
      ? { paymentStatus: "authorised" as const, payment: b.payment && { ...b.payment, tries: 0, failureReason: undefined, needsAction: undefined } }
      : {}),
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
    } else issues = ["Cleaner no longer exists"];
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
    actorRole: actor.role,
    actorName: actor.name,
  });

  let outcome: Outcome = b.proId ? (keep ? "retained" : "removed") : "none";
  let booking = keep ? moved : released;
  let res = await applyChange(b.ref, row.updatedAt, booking, event(outcome));
  if (!res.ok && res.code === "partner_busy") {
    // Someone else booked the partner at the same moment — release them instead
    outcome = "removed";
    issues = ["Cleaner became busy at the new time"];
    booking = released;
    res = await applyChange(b.ref, row.updatedAt, booking, event(outcome));
  }
  if (!res.ok) return { ok: false as const, error: res.message };
  if (outcome === "removed" && b.proId) await noticeToPartner(b.proId, "Job moved — you've been released", `${b.serviceName} ${b.ref} moved from ${b.date} ${b.time} to ${date} ${time}, when you're not free. It's no longer in your schedule.`, b.ref);
  return { ok: true as const, booking, outcome, issues };
}

export type Moved = { ok: true; booking: Booking; bookings: Booking[]; partner: Outcome; moved: number };

/**
 * Move a booking and tell the customer and the admins. The caller checks who may do this and to which times.
 * For a repeat booking, scope "one" moves only this visit; "future" moves this visit and every later one
 * (the repeat continues from the new day and time).
 */
export async function rescheduleFor(row: { booking: Booking; updatedAt: string }, date: string, time: string, reason: string, scope: "one" | "future", actor: Mover): Promise<Moved | Fail> {
  const b = row.booking;
  const ref = b.ref;
  try {
    if (b.status !== "pending" && b.status !== "confirmed") return fail(`This booking is ${b.status} and can't be rescheduled.`);
    if (b.paymentStatus === "processing") return fail("We're taking the payment for this booking right now. Please try again in a minute.");
    if (!DATE.test(date) || !TIME.test(time) || !ALL_SLOTS.includes(time)) return fail("Choose a new date and time.");
    if (date === b.date && time === b.time) return fail("Choose a different date or time.");
    const why = String(reason ?? "")
      .trim()
      .slice(0, 300);
    const where = `from ${b.date} ${b.time} to ${date} ${time}`;
    const why2 = why ? ` Reason: “${why}”.` : "";

    if (scope === "future" && b.series) {
      const series = await readSeries(b.series.id);
      if (!series) return fail("This repeat booking couldn't be found. Please contact support.");
      const next: BookingSeries = { ...series, anchorDate: date, anchorIndex: b.series.index, time };
      if (!series.active || !(await updateActiveSeries(next))) return fail("This repeat plan has been cancelled, so it can't be moved.");
      const visits = (await seriesVisits(series.id)).filter((v) => v.booking.series!.index >= b.series!.index && (isUpcoming(v.booking) || v.booking.ref === ref));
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
      await notifyAdmins(released ? "Repeat booking moved — visits need a cleaner" : "Repeat booking moved", `${actor.name} moved ${ref} and all later visits (${done.length} in total) ${where}; the repeat is now ${day}s at ${time}. ${kept ? `Cleaner kept on ${kept} visit(s). ` : ""}${released ? `${released} visit(s) need a cleaner.` : ""}${why2}`);
      const first = done.find((x) => x.ref === ref) ?? done[0];
      emailRescheduled(first, { date: b.date, time: b.time }, released ? "removed" : kept ? "retained" : "none", done.length, released ? `${released} visit(s) need a cleaner` : undefined);
      return { ok: true, booking: first, bookings: done, partner: released ? "removed" : kept ? "retained" : "none", moved: done.length };
    }

    const r = await moveVisit(row, date, time, why, actor);
    if (!r.ok) return fail(r.error);
    const what = `${actor.name} moved ${ref}${actor.role === "customer" ? "" : ` for ${b.customer.name}`}${b.series ? " (one visit of a repeat booking)" : ""} ${where}`;
    if (r.outcome === "retained") await notifyAdmins("Booking rescheduled — cleaner kept", `${what}. The same cleaner is free and stays assigned.${why2}`);
    else if (r.outcome === "removed") await notifyAdmins("Rescheduled booking needs a cleaner", `${what}. The previous cleaner was released (${r.issues.join("; ")}) — please assign a cleaner.${why2}`);
    else await notifyAdmins("Booking rescheduled", `${what}. It is still waiting for a cleaner.${why2}`);
    emailRescheduled(r.booking, { date: b.date, time: b.time }, r.outcome, 1, r.issues.join("; "));
    return { ok: true, booking: r.booking, bookings: [r.booking], partner: r.outcome, moved: 1 };
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Something went wrong. Please try again.");
  }
}
