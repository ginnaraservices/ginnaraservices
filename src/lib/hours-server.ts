import "server-only";
import type Stripe from "stripe";
import type { Booking, BookingSeries, PriceBreakdown, Service, ServiceExtra, SiteSettings } from "@/types";
import { all, one } from "@/lib/booking-server";
import { applyChange, proBookings, readBooking, readPro } from "@/lib/booking-change";
import { partnerChecks } from "@/lib/assign";
import { calculatePrice } from "@/lib/pricing";
import { collectedPence, hoursUntil, isUpcoming, toPence } from "@/lib/policy";
import { stripe } from "@/lib/stripe";
import { defaultCard, failure, idOf, ledger, notify, refundAcross, stripeCustomerFor } from "@/lib/payments-server";
import { noticeToPartner, notifyAdmins } from "@/lib/cancellation-server";
import { readSeries, seriesVisits, updateActiveSeries } from "@/lib/series-server";
import { emailHoursChanged } from "@/lib/email/notify";
import { DEFAULT_SETTINGS } from "@/data/mock-settings";
import { round2 } from "@/lib/utils";

/*
 * Change how many hours a booking is (and so its price).
 * - Customers may only ADD hours, up to 24h before the clean (in Reschedule). Staff may add or remove hours any time before it starts.
 * - Not charged yet (charged 24h before): only the price changes; the card is charged the new price as usual.
 * - Already paid by card: only the DIFFERENCE moves. More hours → the extra time is charged as its own payment
 *   (the customer confirms it in the browser if their bank asks). Fewer hours (staff only) → the difference is refunded.
 * - The assigned cleaner is kept if free for the new length, otherwise released to "Needs a cleaner".
 */

type Fail = { ok: false; error: string };
const fail = (error: string): Fail => ({ ok: false, error });
export type HoursActor = { id: string; role: string; name: string; staff: boolean };
type Outcome = "retained" | "removed" | "none";
type Row = { booking: Booking; updatedAt: string };

export const MAX_HOURS = 12;
const pounds = (p: number) => `£${(p / 100).toFixed(2)}`;

async function context(b: Booking) {
  const [services, extras, settingsRow] = await Promise.all([all<Service>("services"), all<ServiceExtra>("extras"), one<SiteSettings>("site_config", "settings")]);
  return { service: services.find((s) => s.id === b.serviceId), extras, settings: { ...DEFAULT_SETTINGS, ...settingsRow } };
}

/** New price at the new length. A discount already given on this booking is kept (same amount). */
function priceAt(b: Booking, hours: number, service: Service, settings: SiteSettings, extras: ServiceExtra[]): PriceBreakdown {
  const p = calculatePrice(service, { ...b.options, hours }, settings, undefined, extras);
  const discount = Math.min(b.pricing.couponDiscount ?? 0, p.total);
  return { ...p, couponCode: b.pricing.couponCode, couponDiscount: discount, total: round2(Math.max(0, p.total - discount)) };
}

const paidByCard = (b: Booking) => b.billing === "stripe" && b.paymentStatus === "paid" && b.payment?.provider === "stripe" && !!b.payment.intentId;
/** Pence to collect (>0) or give back (<0) to move this booking to the new price. 0 when it isn't paid yet. */
const balance = (b: Booking, pricing: PriceBreakdown) => (paidByCard(b) ? toPence(pricing.total) - collectedPence(b) : 0);

/** Everything that must be true before the length can change. Returns an error message, or null. */
function problem(b: Booking, hours: number, service: Service | undefined, actor: HoursActor): string | null {
  if (b.status !== "pending" && b.status !== "confirmed") return `This booking is ${b.status}, so its hours can't be changed.`;
  if (!service) return "This service isn't available any more.";
  if (service.packages?.length) return "This service has a fixed price by property size, so its hours can't be changed.";
  if (!(hours >= service.minHours && hours <= MAX_HOURS) || Math.round(hours * 2) !== hours * 2) return `Choose between ${service.minHours} and ${MAX_HOURS} hours, in half hours.`;
  if (hours === b.options.hours) return "Choose a different number of hours.";
  if (!actor.staff && hours < b.options.hours) return "You can add hours online. To shorten a booking, please contact us.";
  if (!(hoursUntil(b) > 0)) return "This cleaning has already started.";
  if (b.paymentStatus === "processing") return "We're taking the payment for this booking right now. Please try again in a minute.";
  return null;
}

export type HoursQuote = { ok: true; hoursFrom: number; hoursTo: number; oldTotal: number; newTotal: number; payNowPence: number; refundPence: number; paid: boolean; visits: number; futureTotal?: number };

/** What the change would cost — nothing is saved */
export async function quoteHours(row: Row, hours: number, scope: "one" | "future", actor: HoursActor): Promise<HoursQuote | Fail> {
  const b = row.booking;
  const { service, settings, extras } = await context(b);
  const err = problem(b, hours, service, actor);
  if (err) return fail(err);
  const pricing = priceAt(b, hours, service!, settings, extras);
  const diff = balance(b, pricing);
  const later = scope === "future" && b.series ? (await seriesVisits(b.series.id)).filter((v) => v.booking.series!.index > b.series!.index && isUpcoming(v.booking)) : [];
  const futureTotal = later.length ? priceAt({ ...later[0].booking, pricing: { ...later[0].booking.pricing, couponDiscount: 0, couponCode: undefined } }, hours, service!, settings, extras).total : undefined;
  return { ok: true, hoursFrom: b.options.hours, hoursTo: hours, oldTotal: b.pricing.total, newTotal: pricing.total, payNowPence: Math.max(0, diff), refundPence: Math.max(0, -diff), paid: paidByCard(b), visits: 1 + later.length, futureTotal };
}

/* ---------------- Charging the extra time ---------------- */

type TopUpMeta = { ref: string; hoursFrom: number; hoursTo: number; scope: "one" | "future"; actor: HoursActor };

/** Charge only the extra amount to the saved card. Off-session for staff; on-session for the customer (their bank may ask them to confirm). */
async function createTopUp(b: Booking, amountPence: number, m: TopUpMeta, onSession: boolean): Promise<{ ok: true; pi: Stripe.PaymentIntent } | Fail> {
  const cus = await stripeCustomerFor(b.customerId!);
  const pm = cus && defaultCard(cus);
  if (!cus || !pm) return fail("There's no saved card for this booking. Please add a card in My account → Personal info first.");
  try {
    const pi = await stripe().paymentIntents.create(
      {
        amount: amountPence,
        currency: "gbp",
        customer: cus.id,
        payment_method: pm,
        allowed_payment_method_types: ["card"],
        confirm: true,
        ...(onSession ? {} : { off_session: true }),
        description: `Extra time ${m.hoursFrom}h → ${m.hoursTo}h · ${b.serviceName} · ${b.date} ${b.time} · ${b.ref}`,
        // kind "hours_topup" (and no booking_ref) so the webhook never mistakes it for a second payment of the visit
        metadata: { kind: "hours_topup", topup_for: b.ref, hours_from: String(m.hoursFrom), hours_to: String(m.hoursTo), scope: m.scope, customer_id: b.customerId!, actor_id: m.actor.id, actor_role: m.actor.role, actor_name: m.actor.name.slice(0, 80), actor_staff: m.actor.staff ? "1" : "" },
      },
      { idempotencyKey: `topup-${b.ref}-${m.hoursFrom}-${m.hoursTo}-${collectedPence(b)}-${b.extraPayments?.length ?? 0}-${Math.floor(Date.now() / 60_000)}` },
    );
    return { ok: true, pi };
  } catch (e) {
    return fail(`${failure(e).reason}. The hours weren't changed.`);
  }
}

async function giveBack(pi: Stripe.PaymentIntent, why: string) {
  // The browser and the webhook may finish the same payment at once: never refund one the booking already counts
  const ref = pi.metadata?.topup_for;
  const now = ref ? (await readBooking(ref))?.booking : null;
  if (now?.extraPayments?.some((x) => x.intentId === pi.id)) return;
  try {
    await stripe().refunds.create({ payment_intent: pi.id, metadata: { reason: why, topup_for: pi.metadata?.topup_for ?? "" } }, { idempotencyKey: `topup-undo-${pi.id}` });
  } catch (e) {
    await notify("Refund an extra-time payment", `Payment ${pi.id} (${pounds(pi.amount)}) for ${pi.metadata?.topup_for} couldn't be refunded automatically: ${e instanceof Error ? e.message : e}. Please refund it in Stripe.`);
  }
}

/* ---------------- Changing one visit ---------------- */

type Pay = { kind: "none" } | { kind: "paid"; pi: Stripe.PaymentIntent } | { kind: "offSession"; meta: TopUpMeta };

async function changeVisit(row: Row, hours: number, pricing: PriceBreakdown, actor: HoursActor, pay: Pay) {
  const b = row.booking;
  const now = new Date().toISOString();
  const diff = balance(b, pricing);
  const changed: Booking = { ...b, options: { ...b.options, hours }, pricing, hoursChangedAt: now, hoursChangedFrom: b.options.hours };

  // The extra time is paid before the change is saved
  let topUp: Stripe.PaymentIntent | null = null;
  if (diff > 0) {
    if (pay.kind === "paid") {
      if (pay.pi.amount !== diff) {
        await giveBack(pay.pi, "price_changed");
        return fail("The price changed while you were paying, so your payment was refunded. Please try again.");
      }
      topUp = pay.pi;
    } else if (pay.kind === "offSession") {
      const r = await createTopUp(b, diff, pay.meta, false);
      if (!r.ok) return r;
      if (r.pi.status !== "succeeded") {
        await stripe().paymentIntents.cancel(r.pi.id).catch(() => undefined);
        return fail("The customer's bank wants them to confirm this payment, so the hours weren't changed. Ask the customer to add the hours themselves in Reschedule.");
      }
      topUp = r.pi;
    } else return fail("The extra time needs to be paid first.");
  }

  // The cleaner stays if they're free for the whole new length
  let keep = false;
  if (b.proId) {
    const pro = await readPro(b.proId);
    keep = !!pro && partnerChecks(pro, changed, b.time, await proBookings(pro.id)).hard.length === 0;
  }

  const paidChanged: Booking = topUp ? { ...changed, extraPayments: [...(b.extraPayments ?? []), { intentId: topUp.id, amountPence: topUp.amount, chargedAt: now, note: `${b.options.hours}h → ${hours}h` }] } : changed;
  const event = (outcome: Outcome) => ({
    kind: "rescheduled" as const,
    prevDate: b.date,
    prevTime: b.time,
    newDate: b.date,
    newTime: b.time,
    prevProId: b.proId,
    newProId: outcome === "retained" ? b.proId : undefined,
    partnerOutcome: outcome,
    actorId: actor.id,
    actorRole: actor.role,
    actorName: actor.name,
    details: { change: "hours", hours_from: b.options.hours, hours_to: hours, old_total: b.pricing.total, new_total: pricing.total, ...(topUp ? { extra_paid_pence: topUp.amount, extra_payment: topUp.id } : {}), ...(diff < 0 ? { refund_pence: -diff } : {}) },
  });
  let outcome: Outcome = b.proId ? (keep ? "retained" : "removed") : "none";
  let next: Booking = keep ? paidChanged : { ...paidChanged, proId: undefined, assignedAt: undefined };
  let res = await applyChange(b.ref, row.updatedAt, next, event(outcome));
  if (!res.ok && res.code === "partner_busy") {
    outcome = "removed";
    next = { ...paidChanged, proId: undefined, assignedAt: undefined };
    res = await applyChange(b.ref, row.updatedAt, next, event(outcome));
  }
  if (!res.ok) {
    if (topUp) {
      // Saved by the other path (browser vs webhook) in the meantime? Then this is a success, not a failure.
      const latest = (await readBooking(b.ref))?.booking;
      if (latest?.extraPayments?.some((x) => x.intentId === topUp.id)) return { ok: true as const, booking: latest, outcome: "none" as Outcome, money: { extraPence: topUp.amount, refundPence: 0 }, already: true };
      // Not saved: give the extra payment straight back so nobody pays for time they didn't get
      await giveBack(topUp, "hours_change_not_saved");
    }
    return fail(res.message);
  }

  if (topUp) await ledger({ booking_ref: b.ref, customer_id: b.customerId!, series_id: b.series?.id ?? null, kind: "pay_now", status: "succeeded", amount_pence: topUp.amount, stripe_payment_intent_id: topUp.id, stripe_customer_id: idOf(topUp.customer) ?? null, stripe_payment_method_id: idOf(topUp.payment_method as string | null) ?? null, card_label: b.card ?? null, paid_at: now });
  let refunded = 0;
  if (diff < 0) {
    const r = await refundAcross(b.ref, -diff, `hours-${now}`, { reason: "hours_reduced" });
    if (r.ok) refunded = -diff;
    else await notify("Refund for fewer hours not sent", `${b.ref} was shortened to ${hours}h but the ${pounds(-diff)} refund failed: ${r.error}. Please refund it in Stripe.`);
  }
  if (outcome === "removed" && b.proId) await noticeToPartner(b.proId, "Job changed — you've been released", `${b.serviceName} ${b.ref} on ${b.date} at ${b.time} is now ${hours} hours, and you're not free for that long. It's no longer in your schedule.`, b.ref);
  const saved = (await readBooking(b.ref))?.booking ?? next;
  return { ok: true as const, booking: saved, outcome, money: { extraPence: topUp?.amount ?? 0, refundPence: refunded } };
}

/* ---------------- Whole change (one visit, or this and later visits) ---------------- */

export type HoursChanged = { ok: true; booking: Booking; bookings: Booking[]; partner: Outcome; changed: number; extraPence: number; refundPence: number };

async function runChange(row: Row, hours: number, scope: "one" | "future", actor: HoursActor, pay: Pay): Promise<HoursChanged | Fail> {
  const b = row.booking;
  const { service, settings, extras } = await context(b);
  const err = problem(b, hours, service, actor);
  if (err) {
    if (pay.kind === "paid") {
      const latest = (await readBooking(b.ref))?.booking;
      if (latest?.extraPayments?.some((x) => x.intentId === pay.pi.id)) return { ok: true, booking: latest, bookings: [latest], partner: "none", changed: 1, extraPence: pay.pi.amount, refundPence: 0 };
      await giveBack(pay.pi, "hours_change_refused");
    }
    return fail(err);
  }
  const svc = service!;
  const who = actor.staff ? `${actor.name} changed ${b.ref} for ${b.customer.name}` : `${b.customer.name} changed ${b.ref}`;
  const meta: TopUpMeta = { ref: b.ref, hoursFrom: b.options.hours, hoursTo: hours, scope, actor };

  const first = await changeVisit(row, hours, priceAt(b, hours, svc, settings, extras), actor, pay);
  if (!first.ok) return first;
  if ("already" in first) return { ok: true, booking: first.booking, bookings: [first.booking], partner: "none", changed: 1, extraPence: first.money.extraPence, refundPence: 0 };
  const done: Booking[] = [first.booking];
  let released = first.outcome === "removed" ? 1 : 0;

  if (scope === "future" && b.series) {
    const series = await readSeries(b.series.id);
    if (series?.active) {
      // Later visits are created from the plan's template, at the regular price (no discount code)
      const templatePrice = calculatePrice(svc, { ...series.template.options, hours }, settings, undefined, extras);
      const nextSeries: BookingSeries = { ...series, template: { ...series.template, options: { ...series.template.options, hours }, pricing: templatePrice } };
      await updateActiveSeries(nextSeries);
      const later = (await seriesVisits(series.id)).filter((v) => v.booking.series!.index > b.series!.index && isUpcoming(v.booking) && v.booking.options.hours !== hours);
      for (const v of later) {
        if (problem(v.booking, hours, svc, { ...actor, staff: true })) continue;
        // Later visits are normally not charged yet; one that is gets its difference charged or refunded on the saved card
        const r = await changeVisit(v, hours, priceAt(v.booking, hours, svc, settings, extras), actor, { kind: "offSession", meta: { ...meta, ref: v.booking.ref, hoursFrom: v.booking.options.hours } });
        if (!r.ok) {
          await notifyAdmins("Hours change stopped part-way", `${who}: ${done.length} visit(s) changed to ${hours}h, then ${v.booking.ref} failed: ${r.error}`);
          break;
        }
        done.push(r.booking);
        if (r.outcome === "removed") released++;
      }
    }
  }

  const money = first.money;
  await notifyAdmins(
    released ? "Hours changed — booking needs a cleaner" : "Booking hours changed",
    `${who} from ${b.options.hours}h to ${hours}h${done.length > 1 ? ` (${done.length} visits)` : ""}. Price ${pounds(toPence(b.pricing.total))} → ${pounds(toPence(first.booking.pricing.total))}.${money.extraPence ? ` Extra ${pounds(money.extraPence)} paid by card.` : ""}${money.refundPence ? ` ${pounds(money.refundPence)} refunded.` : ""}${released ? ` ${released} visit(s) need a cleaner.` : ""}`,
  );
  emailHoursChanged(first.booking, b.options.hours, b.pricing.total, released ? "removed" : first.outcome, done.length, money);
  return { ok: true, booking: first.booking, bookings: done, partner: released ? "removed" : first.outcome, changed: done.length, extraPence: money.extraPence, refundPence: money.refundPence };
}

/** Staff change: the difference is charged to the saved card (off-session) or refunded. */
export async function changeHoursFor(row: Row, hours: number, scope: "one" | "future", actor: HoursActor): Promise<HoursChanged | Fail> {
  try {
    return await runChange(row, hours, scope, actor, { kind: "offSession", meta: { ref: row.booking.ref, hoursFrom: row.booking.options.hours, hoursTo: hours, scope, actor } });
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Something went wrong. Please try again.");
  }
}

export type HoursStart = HoursChanged | { ok: true; confirm: true; clientSecret: string; intentId: string; amountPence: number };

/**
 * Customer adds hours. Not paid yet → changed straight away. Paid → only the extra time is charged to their saved
 * card now; if the bank wants them to confirm, the browser does that and then calls finishTopUp.
 */
export async function startCustomerHours(row: Row, hours: number, scope: "one" | "future", actor: HoursActor): Promise<HoursStart | Fail> {
  try {
    const b = row.booking;
    const { service, settings, extras } = await context(b);
    const err = problem(b, hours, service, actor);
    if (err) return fail(err);
    const diff = balance(b, priceAt(b, hours, service!, settings, extras));
    if (diff <= 0) return await runChange(row, hours, scope, actor, { kind: "none" });
    const r = await createTopUp(b, diff, { ref: b.ref, hoursFrom: b.options.hours, hoursTo: hours, scope, actor }, true);
    if (!r.ok) return r;
    if (r.pi.status === "succeeded") return await applyTopUp(r.pi);
    if (r.pi.status === "requires_action") return { ok: true, confirm: true, clientSecret: r.pi.client_secret!, intentId: r.pi.id, amountPence: r.pi.amount };
    return fail("The payment didn't go through, so the hours weren't changed.");
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Something went wrong. Please try again.");
  }
}

/** After the customer confirmed the payment in the browser: check it with Stripe, then change the hours */
export async function finishTopUp(ref: string, customerId: string, intentId: string): Promise<HoursChanged | Fail> {
  if (!/^pi_\w+$/.test(intentId)) return fail("Payment not found.");
  const pi = await stripe().paymentIntents.retrieve(intentId);
  if (pi.metadata?.kind !== "hours_topup" || pi.metadata.topup_for !== ref || pi.metadata.customer_id !== customerId) return fail("This payment doesn't belong to your booking.");
  if (pi.status === "processing") return fail("Your payment is still being processed. Your booking will update as soon as it's confirmed.");
  if (pi.status !== "succeeded") return fail("The payment wasn't completed, so the hours weren't changed.");
  return applyTopUp(pi);
}

/**
 * A paid extra-time payment: apply the hours change it was for. Safe to run twice (browser + webhook).
 * If the booking changed meanwhile so the payment no longer fits, the payment is refunded.
 */
export async function applyTopUp(pi: Stripe.PaymentIntent): Promise<HoursChanged | Fail> {
  const m = pi.metadata ?? {};
  const row = m.topup_for ? await readBooking(m.topup_for) : null;
  if (!row) return fail("Booking not found.");
  const b = row.booking;
  if (b.extraPayments?.some((x) => x.intentId === pi.id)) return { ok: true, booking: b, bookings: [b], partner: "none", changed: 1, extraPence: pi.amount, refundPence: 0 }; // already done
  const actor: HoursActor = { id: m.actor_id ?? b.customerId ?? "", role: m.actor_role ?? "customer", name: m.actor_name ?? b.customer.name, staff: m.actor_staff === "1" };
  if (b.options.hours !== Number(m.hours_from)) {
    await giveBack(pi, "booking_changed");
    return fail("Your booking changed while you were paying, so your payment was refunded. Please try again.");
  }
  return runChange(row, Number(m.hours_to), m.scope === "future" ? "future" : "one", actor, { kind: "paid", pi });
}
