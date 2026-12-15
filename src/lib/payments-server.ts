import "server-only";
import type Stripe from "stripe";
import type { Booking, Customer, PaymentStatus } from "@/types";
import { supabaseAdmin } from "@/lib/supabase/server";
import { applyChange, readBooking } from "@/lib/booking-change";
import { stripe } from "@/lib/stripe";
import { CHARGE_BEFORE_HOURS, hoursUntil, isUnpaid, PAY_CUTOFF_HOURS, toPence } from "@/lib/policy";
import { uid } from "@/lib/utils";
import { emailPaymentFailed, emailRefundCompleted, emailRefundFailed, later, toAdmin } from "@/lib/email/notify";
import { adminAttention } from "@/lib/email/templates";

/*
 * Card payments through Stripe.
 * - The first visit (or a one-off clean) is paid at checkout and the card is saved for later visits (checkout-server.ts).
 * - Every later visit is charged off-session 24 hours before it starts (chargeBooking), retried on a schedule if it fails,
 *   and cancelled at the 4-hour cutoff if still unpaid (cancellation-server.ts → cancelUnpaid).
 * - Cancellations refund through Stripe (stripeRefund) or charge only the fee (stripeFee).
 * Every Stripe call that moves money has an idempotency key, so running anything twice never charges or refunds twice.
 * Customers can edit their own customer row, so nothing Stripe-related in it is trusted: the Stripe customer is
 * always re-checked (metadata.ginnara_id) and the card charged is the one saved in Stripe.
 * Every PaymentIntent is also written to the payments table, and every automatic attempt to payment_attempts.
 */

export type CardInfo = { brand: string; last4: string; expMonth: number; expYear: number; label: string };
type Fail = { ok: false; error: string };

const db = () => supabaseAdmin();
const SAFE_ID = /^[\w-]{1,80}$/;
/** A "processing" charge older than this is treated as interrupted and finished by the next run */
export const STALE_MS = 10 * 60_000;

const brandName = (b: string) => (b === "amex" ? "Amex" : b === "mastercard" ? "Mastercard" : b === "visa" ? "Visa" : b.charAt(0).toUpperCase() + b.slice(1));
export const cardOf = (pm: Stripe.PaymentMethod): CardInfo | null => (pm.card ? { brand: pm.card.brand, last4: pm.card.last4, expMonth: pm.card.exp_month, expYear: pm.card.exp_year, label: `${brandName(pm.card.brand)} •••• ${pm.card.last4}` } : null);
export const idOf = (x: string | { id: string } | null | undefined) => (typeof x === "string" ? x : x?.id);

export async function notify(title: string, body: string, type: "booking" | "payment" = "payment") {
  const id = uid("ntf");
  await db()
    .from("notifications")
    .insert({ id, data: { id, type, title, body, createdAt: new Date().toISOString(), read: false, section: type === "payment" ? "payments" : "bookings" } });
}

/* ---------------- Payment records (payments / payment_attempts tables) ---------------- */

export type LedgerStatus = "requires_payment" | "processing" | "succeeded" | "failed" | "requires_action" | "canceled" | "refunded" | "partially_refunded";
export type LedgerRow = {
  booking_ref?: string | null;
  customer_id: string;
  series_id?: string | null;
  kind: "initial" | "recurring" | "pay_now" | "fee";
  status: LedgerStatus;
  amount_pence: number;
  stripe_payment_intent_id: string;
  stripe_customer_id?: string | null;
  stripe_payment_method_id?: string | null;
  card_label?: string | null;
  attempt?: number | null;
  failure_code?: string | null;
  failure_message?: string | null;
  paid_at?: string | null;
};

/** Record a PaymentIntent (one row per intent — repeated calls update the same row). Never blocks a payment. */
export async function ledger(row: LedgerRow) {
  try {
    const { error } = await db().from("payments").upsert(row, { onConflict: "stripe_payment_intent_id" });
    if (error) console.warn("[payments] ledger:", error.message);
  } catch (e) {
    console.warn("[payments] ledger:", e);
  }
}

async function ledgerStatus(intentId: string, status: LedgerStatus, extra: Partial<LedgerRow> = {}) {
  try {
    await db()
      .from("payments")
      .update({ status, ...extra })
      .eq("stripe_payment_intent_id", intentId);
  } catch {
    /* table not installed yet */
  }
}

async function recordAttempt(a: { booking_ref: string; customer_id?: string; kind: string; attempt_no: number; stripe_payment_intent_id?: string; status: "succeeded" | "failed" | "requires_action" | "processing"; failure_code?: string; failure_message?: string; requires_action?: boolean }) {
  try {
    let payment_id: string | null = null;
    if (a.stripe_payment_intent_id) payment_id = ((await db().from("payments").select("id").eq("stripe_payment_intent_id", a.stripe_payment_intent_id).maybeSingle()).data?.id as string) ?? null;
    const { error } = await db()
      .from("payment_attempts")
      .upsert({ ...a, payment_id, requires_action: !!a.requires_action }, { onConflict: "booking_ref,kind,attempt_no", ignoreDuplicates: true });
    if (error) console.warn("[payments] attempt:", error.message);
  } catch (e) {
    console.warn("[payments] attempt:", e);
  }
}

/** Webhook deliveries already handled. Returns false when this event was seen before. */
export async function claimEvent(id: string, type: string) {
  const { error } = await db().from("stripe_events").insert({ id, type });
  if (!error) return true;
  if (error.code === "23505") return false;
  return true; // table missing or other problem: the handlers are idempotent anyway
}
export async function releaseEvent(id: string) {
  await db().from("stripe_events").delete().eq("id", id);
}

/* ---------------- Customers and saved cards ---------------- */

async function customerRow(id: string) {
  const { data } = await db().from("customers").select("data").eq("id", id).maybeSingle();
  return (data?.data as Customer | undefined) ?? null;
}

async function setCustomerFields(id: string, fields: Partial<Customer>) {
  const row = await customerRow(id);
  if (row)
    await db()
      .from("customers")
      .update({ data: { ...row, ...fields } })
      .eq("id", id);
}

/** The Stripe customer of a Ginnara customer — only if Stripe says it belongs to them. `create` makes one if missing. */
export async function stripeCustomerFor(customerId: string, create = false): Promise<Stripe.Customer | null> {
  if (!SAFE_ID.test(customerId)) return null;
  const row = await customerRow(customerId);
  if (!row) return null;
  const mine = (c: Stripe.Customer | Stripe.DeletedCustomer): c is Stripe.Customer => !c.deleted && c.metadata?.ginnara_id === customerId;
  if (row.stripeCustomerId && /^cus_\w+$/.test(row.stripeCustomerId)) {
    try {
      const c = await stripe().customers.retrieve(row.stripeCustomerId);
      if (mine(c)) return c;
    } catch {
      /* not found — look it up below */
    }
  }
  const found = (await stripe().customers.search({ query: `metadata['ginnara_id']:'${customerId}'`, limit: 5 })).data.filter(mine);
  if (found[0]) {
    await setCustomerFields(customerId, { stripeCustomerId: found[0].id });
    return found[0];
  }
  if (!create) return null;
  const c = await stripe().customers.create({ email: row.email, name: row.name, phone: row.phone || undefined, metadata: { ginnara_id: customerId } }, { idempotencyKey: `customer-${customerId}` });
  await setCustomerFields(customerId, { stripeCustomerId: c.id });
  return c;
}

export const defaultCard = (c: Stripe.Customer) => idOf(c.invoice_settings?.default_payment_method as string | Stripe.PaymentMethod | null);

/** The card that will be charged for this customer, or null */
export async function savedCard(customerId: string): Promise<CardInfo | null> {
  const cus = await stripeCustomerFor(customerId);
  const pmId = cus && defaultCard(cus);
  if (!cus || !pmId) return null;
  const pm = await stripe().paymentMethods.retrieve(pmId);
  return idOf(pm.customer) === cus.id ? cardOf(pm) : null;
}

/** Start saving a card: the browser confirms this SetupIntent with Stripe (bank checks happen there) */
export async function startCardSetup(customerId: string) {
  const cus = await stripeCustomerFor(customerId, true);
  if (!cus) throw new Error("We couldn't find your customer profile.");
  const si = await stripe().setupIntents.create({ customer: cus.id, usage: "off_session", allowed_payment_method_types: ["card"], metadata: { ginnara_id: customerId } });
  return si.client_secret!;
}

/**
 * Make a card the one used for all upcoming visits. Visits whose payment failed and that are still payable
 * (more than 4h before the start) are charged to the new card straight away.
 */
export async function makeDefault(customerId: string, cus: Stripe.Customer, pmId: string, opts: { chargeOutstanding?: boolean } = {}) {
  await stripe().customers.update(cus.id, { invoice_settings: { default_payment_method: pmId } });
  const card = cardOf(await stripe().paymentMethods.retrieve(pmId));
  if (!card) throw new Error("Only cards can be saved.");
  await setCustomerFields(customerId, { card: { brand: card.brand, last4: card.last4, expMonth: card.expMonth, expYear: card.expYear } });
  await labelUpcoming(customerId, card.label);
  if (opts.chargeOutstanding !== false) await chargeOutstanding(customerId);
  return card;
}

/** Finish saving a card the browser confirmed. Checks the SetupIntent really belongs to this customer. Safe to repeat. */
export async function finishCardSetup(customerId: string, setupIntentId: string): Promise<CardInfo> {
  if (!/^seti_\w+$/.test(setupIntentId)) throw new Error("Your card wasn't saved. Please enter it again.");
  const [si, cus] = await Promise.all([stripe().setupIntents.retrieve(setupIntentId), stripeCustomerFor(customerId)]);
  if (!cus || idOf(si.customer) !== cus.id || si.metadata?.ginnara_id !== customerId) throw new Error("This card doesn't belong to your account.");
  if (si.status !== "succeeded" || !si.payment_method) throw new Error("Your card wasn't confirmed. Please try again.");
  return makeDefault(customerId, cus, idOf(si.payment_method)!);
}

/** Show the new card on the customer's upcoming bookings and plans (display only) */
async function labelUpcoming(customerId: string, label: string) {
  const { data } = await db().from("bookings").select("data, updated_at").eq("customer_id", customerId).in("status", ["pending", "confirmed"]);
  for (const r of data ?? []) {
    const b = r.data as Booking;
    if (b.billing !== "stripe" || (b.card === label && !b.cardMissing)) continue;
    await db()
      .from("bookings")
      .update({ data: { ...b, card: label, cardMissing: undefined } })
      .eq("id", b.ref)
      .eq("updated_at", r.updated_at);
  }
  const { data: plans } = await db().from("booking_series").select("id, data").eq("customer_id", customerId).eq("active", true);
  for (const p of plans ?? []) {
    const s = p.data as { template: Booking };
    if (s.template?.billing === "stripe")
      await db()
        .from("booking_series")
        .update({ data: { ...s, template: { ...s.template, card: label, cardMissing: undefined } } })
        .eq("id", p.id);
  }
}

/** After a new card is saved: charge this customer's failed visits that can still be paid */
async function chargeOutstanding(customerId: string) {
  const { data } = await db().from("bookings").select("data").eq("customer_id", customerId).in("status", ["pending", "confirmed"]);
  for (const r of data ?? []) {
    const b = r.data as Booking;
    const h = hoursUntil(b);
    const due = h > PAY_CUTOFF_HOURS && h <= CHARGE_BEFORE_HOURS;
    if (b.billing === "stripe" && due && (isUnpaid(b.paymentStatus) || (b.cardMissing && (b.paymentStatus ?? "authorised") === "authorised"))) await chargeBooking(b.ref, { retry: true });
  }
}

/* ---------------- Saving payment results on the booking ---------------- */

type PaymentPatch = Pick<Booking, "paymentStatus" | "payment"> & { cancellation?: Booking["cancellation"] };

/** Write a payment result onto the LATEST version of the booking (other fields may have changed meanwhile) */
export async function savePayment(ref: string, patch: (b: Booking) => PaymentPatch | null, details: Record<string, unknown>) {
  for (let i = 0; i < 4; i++) {
    const row = await readBooking(ref);
    if (!row) return null;
    const p = patch(row.booking);
    if (!p) return row.booking;
    const next: Booking = { ...row.booking, ...p };
    const res = await applyChange(ref, row.updatedAt, next, { kind: "charged", newDate: next.date, newTime: next.time, partnerOutcome: "none", actorRole: "system", actorName: "Stripe", details });
    if (res.ok) return next;
    if (res.code === "partner_busy") {
      // The money has moved, so it must be recorded even if the cleaner's diary has a clash (the admin sorts that out)
      const { data: saved } = await db().from("bookings").update({ data: next }).eq("id", ref).eq("updated_at", row.updatedAt).select("id");
      if (saved?.length) return next;
      continue;
    }
    if (res.code !== "booking_changed") throw new Error(res.message);
  }
  throw new Error("The booking kept changing while the payment was saved.");
}

/** Stripe puts a request id in front of its messages: "[req_…] Your card was declined." */
export const clean = (m: string) => m.replace(/^\[req_\w+\]\s*/, "");

type Failure = { reason: string; code?: string; needsAction: boolean; intentId?: string };
export function failure(e: unknown): Failure {
  const err = e as { type?: string; code?: string; decline_code?: string; message?: string; payment_intent?: { id: string } };
  const needsAction = err.code === "authentication_required";
  const reason = needsAction ? "Your bank asked you to confirm this payment" : err.decline_code === "insufficient_funds" ? "Card declined: not enough funds" : err.code === "expired_card" ? "Card expired" : err.type === "StripeCardError" ? `Card declined${err.message ? `: ${clean(err.message)}` : ""}` : (err.message && clean(err.message)) || "The payment couldn't be taken";
  return { reason: reason.slice(0, 200), code: err.decline_code ?? err.code, needsAction, intentId: err.payment_intent?.id };
}

/* ---------------- Charging a visit ---------------- */

export type ChargeResult = "paid" | "failed" | "requires_action" | "skipped";

/**
 * Charge one booking's saved card off-session. Runs for Stripe bookings that aren't charged yet; `retry` also
 * re-tries a failed one (retry schedule, admin, or after the customer saved a new card).
 * The booking is first marked "processing" so a cancellation or a second job can't run at the same moment.
 */
export async function chargeBooking(ref: string, opts: { retry?: boolean; kind?: "initial" | "recurring" } = {}): Promise<ChargeResult> {
  const row = await readBooking(ref);
  if (!row) return "skipped";
  const b = row.booking;
  if (b.billing !== "stripe" || !b.customerId || !["pending", "confirmed", "completed"].includes(b.status)) return "skipped";
  const st = b.paymentStatus ?? "authorised";
  const stale = st === "processing" && Date.now() - Date.parse(b.payment?.claimedAt ?? "") > STALE_MS;
  if (!(st === "authorised" || stale || (opts.retry && isUnpaid(st)))) return "skipped";

  // Same attempt number when finishing an interrupted charge → same idempotency key → never a second charge
  const attempt = stale ? (b.payment?.attempt ?? 1) : (b.payment?.attempt ?? 0) + 1;
  const tries = stale ? (b.payment?.tries ?? 1) : (b.payment?.tries ?? 0) + 1;
  const kind = opts.kind ?? b.payment?.kind ?? "recurring";
  const amountPence = toPence(b.pricing.total);
  const claimed: Booking = { ...b, paymentStatus: "processing", payment: { amountPence, provider: "stripe", attempt, tries, kind, claimedAt: new Date().toISOString() } };
  const { data: got } = await db().from("bookings").update({ data: claimed }).eq("id", ref).eq("updated_at", row.updatedAt).select("id");
  if (!got?.length) return "skipped"; // someone else is handling it

  let paid: Stripe.PaymentIntent | null = null;
  let fail: Failure | null = null;
  let cusId: string | undefined;
  let pmId: string | undefined;
  try {
    const cus = await stripeCustomerFor(b.customerId);
    const pm = cus && defaultCard(cus);
    cusId = cus?.id;
    pmId = pm ?? undefined;
    if (!cus || !pm) fail = { reason: "No card saved", code: "no_card", needsAction: false };
    else {
      const pi = await stripe().paymentIntents.create(
        {
          amount: amountPence,
          currency: "gbp",
          customer: cus.id,
          payment_method: pm,
          allowed_payment_method_types: ["card"],
          off_session: true,
          confirm: true,
          description: `${b.serviceName} · ${b.date} ${b.time} · ${ref}`,
          metadata: { booking_ref: ref, kind: "visit", charge: kind, attempt: String(attempt), customer_id: b.customerId, series_id: b.series?.id ?? "" },
        },
        { idempotencyKey: `charge-${ref}-${attempt}` },
      );
      if (pi.status === "succeeded") paid = pi;
      else fail = { reason: pi.status === "requires_action" ? "Your bank asked you to confirm this payment" : `Payment ${pi.status.replace(/_/g, " ")}`, code: pi.status, needsAction: pi.status === "requires_action", intentId: pi.id };
    }
  } catch (e) {
    fail = failure(e);
  }

  const base = { booking_ref: ref, customer_id: b.customerId, series_id: b.series?.id ?? null, kind, amount_pence: amountPence, stripe_customer_id: cusId ?? null, stripe_payment_method_id: pmId ?? null, card_label: b.card ?? null, attempt } as const;
  if (paid) {
    const pi = paid;
    const now = new Date().toISOString();
    await ledger({ ...base, status: "succeeded", stripe_payment_intent_id: pi.id, paid_at: now });
    await recordAttempt({ booking_ref: ref, customer_id: b.customerId, kind: "charge", attempt_no: attempt, stripe_payment_intent_id: pi.id, status: "succeeded" });
    await savePayment(ref, (x) => (x.paymentStatus === "processing" ? { paymentStatus: "paid", payment: { amountPence: pi.amount, chargedAt: now, provider: "stripe", intentId: pi.id, attempt, tries, kind } } : null), { amount_pence: pi.amount, provider: "stripe", intent: pi.id, attempt });
    return "paid";
  }
  const f = fail!;
  if (f.intentId) await ledger({ ...base, status: f.needsAction ? "requires_action" : "failed", stripe_payment_intent_id: f.intentId, failure_code: f.code ?? null, failure_message: f.reason });
  await recordAttempt({ booking_ref: ref, customer_id: b.customerId, kind: "charge", attempt_no: attempt, stripe_payment_intent_id: f.intentId, status: f.needsAction ? "requires_action" : "failed", failure_code: f.code, failure_message: f.reason, requires_action: f.needsAction });
  const status: PaymentStatus = f.needsAction ? "requires_action" : "failed";
  const wasActionNeeded = b.paymentStatus === "requires_action";
  const saved = await savePayment(ref, (x) => (x.paymentStatus === "processing" ? { paymentStatus: status, payment: { amountPence, provider: "stripe", attempt, tries, kind, intentId: f.intentId, failureReason: f.reason, needsAction: f.needsAction || undefined } } : null), { amount_pence: amountPence, provider: "stripe", failed: true, reason: f.reason, attempt });
  // Tell the customer once per payment cycle (and again if the bank now wants them to confirm)
  if (tries === 1 || (f.needsAction && !wasActionNeeded)) {
    await notify("Payment failed", `${b.customer.name}'s card couldn't be charged for ${ref} (${b.date} ${b.time}): ${f.reason}. We've emailed them to pay.`);
    if (saved) emailPaymentFailed(saved, f.reason);
  }
  return f.needsAction ? "requires_action" : "failed";
}

/* ---------------- Customer pays themselves (after a failed charge) ---------------- */

const owed = (b: Booking) => (b.status === "cancelled" ? (b.refund?.feePence ?? 0) : toPence(b.pricing.total));

/** Is "Pay now" open for this booking? A visit can be paid until the 4-hour cutoff; an uncollected cancellation fee any time. */
export const payable = (b: Booking) => b.billing === "stripe" && isUnpaid(b.paymentStatus) && owed(b) > 0 && (b.status === "cancelled" || ((b.status === "pending" || b.status === "confirmed") && hoursUntil(b) > PAY_CUTOFF_HOURS));

/** Payment the customer confirms in the browser: a failed visit charge, or a cancellation fee that couldn't be taken */
export async function startPayNow(ref: string, customerId: string): Promise<{ ok: true; clientSecret: string; amountPence: number } | Fail> {
  const row = await readBooking(ref);
  const b = row?.booking;
  if (!b || b.customerId !== customerId) return { ok: false, error: "Booking not found." };
  if (!payable(b)) return { ok: false, error: b.status !== "cancelled" && isUnpaid(b.paymentStatus) ? "The payment deadline for this cleaning has passed." : "There's nothing to pay for this booking." };
  const cus = await stripeCustomerFor(customerId, true);
  if (!cus) return { ok: false, error: "We couldn't find your customer profile." };
  const amount = owed(b);
  const fee = b.status === "cancelled";
  const pi = await stripe().paymentIntents.create(
    {
      amount,
      currency: "gbp",
      customer: cus.id,
      setup_future_usage: "off_session",
      allowed_payment_method_types: ["card"],
      description: `${fee ? "Cancellation fee" : b.serviceName} · ${b.date} ${b.time} · ${ref}`,
      metadata: { booking_ref: ref, kind: fee ? "fee" : "visit", pay_now: "1", customer_id: customerId, series_id: b.series?.id ?? "" },
    },
    { idempotencyKey: `paynow-${ref}-${b.payment?.attempt ?? 0}-${amount}` },
  );
  await ledger({ booking_ref: ref, customer_id: customerId, series_id: b.series?.id ?? null, kind: fee ? "fee" : "pay_now", status: "requires_payment", amount_pence: amount, stripe_payment_intent_id: pi.id, stripe_customer_id: cus.id });
  return { ok: true, clientSecret: pi.client_secret!, amountPence: amount };
}

/** After the browser confirmed the payment: check it with Stripe and mark the booking paid */
export async function finishPayNow(ref: string, customerId: string, intentId: string): Promise<{ ok: true; booking: Booking } | Fail> {
  if (!/^pi_\w+$/.test(intentId)) return { ok: false, error: "Payment not found." };
  const [pi, cus] = await Promise.all([stripe().paymentIntents.retrieve(intentId), stripeCustomerFor(customerId)]);
  if (!cus || idOf(pi.customer) !== cus.id || pi.metadata?.booking_ref !== ref) return { ok: false, error: "This payment doesn't belong to your booking." };
  if (pi.status === "processing") return { ok: false, error: "Your payment is being processed. We'll update your booking as soon as it's confirmed." };
  if (pi.status !== "succeeded") return { ok: false, error: "The payment hasn't gone through yet." };
  const booking = await markPaid(pi);
  if (pi.payment_method) await makeDefault(customerId, cus, idOf(pi.payment_method)!).catch(() => undefined);
  return booking ? { ok: true, booking } : { ok: false, error: "Booking not found." };
}

/** A PaymentIntent for a booking succeeded (Pay now, webhook, or a retried charge): record it once */
export async function markPaid(pi: Stripe.PaymentIntent) {
  const ref = pi.metadata?.booking_ref;
  if (!ref) return null;
  const fee = pi.metadata.kind === "fee";
  let doubled = false;
  let tooLate = false;
  const now = new Date().toISOString();
  const b = await savePayment(
    ref,
    (x) => {
      if (x.payment?.intentId === pi.id && x.paymentStatus !== "failed" && x.paymentStatus !== "requires_action" && x.paymentStatus !== "processing") return null; // already recorded
      if (x.status === "cancelled" && !fee) {
        tooLate = x.payment?.intentId !== pi.id || x.paymentStatus !== "paid";
        return null;
      }
      if (x.paymentStatus === "paid" || x.paymentStatus === "refunded" || x.paymentStatus === "partially_refunded") {
        doubled = x.payment?.intentId !== pi.id;
        return null;
      }
      return {
        paymentStatus: "paid",
        payment: { amountPence: pi.amount, chargedAt: now, provider: "stripe", intentId: pi.id, attempt: x.payment?.attempt, tries: x.payment?.tries, kind: x.payment?.kind },
        ...(fee && x.cancellation ? { cancellation: { ...x.cancellation, feeUncollected: undefined } } : {}),
      };
    },
    { amount_pence: pi.amount, provider: "stripe", intent: pi.id, paid_by_customer: pi.metadata.pay_now === "1" },
  );
  if (!b) return null;
  const ledgerKind = fee ? "fee" : pi.metadata.pay_now === "1" ? "pay_now" : pi.metadata.charge === "initial" ? "initial" : "recurring";
  await ledger({ booking_ref: ref, customer_id: b.customerId ?? pi.metadata.customer_id ?? "", series_id: b.series?.id ?? null, kind: ledgerKind, status: "succeeded", amount_pence: pi.amount, stripe_payment_intent_id: pi.id, stripe_customer_id: idOf(pi.customer) ?? null, stripe_payment_method_id: idOf(pi.payment_method as string | null) ?? null, paid_at: now });
  if (tooLate) {
    // Paid after the visit was cancelled (e.g. at the 4-hour cutoff): give the money straight back
    const re = await stripe().refunds.create({ payment_intent: pi.id, metadata: { booking_ref: ref, reason: "paid_after_cancellation" } }, { idempotencyKey: `late-refund-${pi.id}` });
    await ledgerStatus(pi.id, "refunded");
    await notify("Payment refunded automatically", `${b.customer.name} paid £${(pi.amount / 100).toFixed(2)} for ${ref} after it was cancelled. It was refunded automatically (${re.id}).`);
  }
  if (doubled) {
    await notify("Check a payment", `${ref} was paid twice (Stripe payment ${pi.id}). Refund one of them in Stripe.`);
    later(() =>
      toAdmin((br) =>
        adminAttention(
          `double:${pi.id}`,
          `Booking ${ref} may have been paid twice`,
          [
            ["Stripe payment", pi.id],
            ["Amount", `£${(pi.amount / 100).toFixed(2)}`],
          ],
          br,
          "payments",
        ),
      ),
    );
  }
  return (await readBooking(ref))?.booking ?? b;
}

/* ---------------- Cancellation money ---------------- */

/** A cancellation fee that wasn't collected yet (the visit hadn't been charged): charge it now */
export async function stripeFee(ref: string) {
  const row = await readBooking(ref);
  const b = row?.booking;
  if (!b || b.billing !== "stripe" || b.status !== "cancelled" || b.paymentStatus !== "processing" || b.payment?.provider !== "stripe" || b.payment.intentId || !(b.payment.amountPence > 0) || !b.customerId) return b ?? null;
  const amount = b.payment.amountPence;
  let pi: Stripe.PaymentIntent | null = null;
  let f: Failure | null = null;
  try {
    const cus = await stripeCustomerFor(b.customerId);
    const pm = cus && defaultCard(cus);
    if (!cus || !pm) f = { reason: "No card saved", code: "no_card", needsAction: false };
    else {
      pi = await stripe().paymentIntents.create({ amount, currency: "gbp", customer: cus.id, payment_method: pm, allowed_payment_method_types: ["card"], off_session: true, confirm: true, description: `Cancellation fee · ${ref}`, metadata: { booking_ref: ref, kind: "fee", customer_id: b.customerId } }, { idempotencyKey: `fee-${ref}` });
      if (pi.status !== "succeeded") f = { reason: `Payment ${pi.status.replace(/_/g, " ")}`, code: pi.status, needsAction: pi.status === "requires_action", intentId: pi.id };
      await ledger({ booking_ref: ref, customer_id: b.customerId, series_id: b.series?.id ?? null, kind: "fee", status: f ? (f.needsAction ? "requires_action" : "failed") : "succeeded", amount_pence: amount, stripe_payment_intent_id: pi.id, stripe_customer_id: cus.id, stripe_payment_method_id: pm, paid_at: f ? null : new Date().toISOString() });
    }
  } catch (e) {
    f = failure(e);
  }
  if (!f && pi) {
    const intent = pi;
    return savePayment(ref, (x) => (x.paymentStatus !== "processing" ? null : { paymentStatus: "paid", payment: { ...x.payment!, intentId: intent.id, chargedAt: new Date().toISOString() } }), { amount_pence: amount, provider: "stripe", intent: intent.id, fee: true });
  }
  const fail = f!;
  const saved = await savePayment(ref, (x) => (x.paymentStatus !== "processing" ? null : { paymentStatus: "failed", payment: { ...x.payment!, intentId: fail.intentId, failureReason: fail.reason, needsAction: fail.needsAction || undefined }, cancellation: x.cancellation ? { ...x.cancellation, feeUncollected: true } : x.cancellation }), {
    amount_pence: amount,
    provider: "stripe",
    failed: true,
    fee: true,
    reason: fail.reason,
  });
  await notify("Cancellation fee not collected", `${b.customer.name}'s card couldn't be charged the £${(amount / 100).toFixed(2)} cancellation fee for ${ref}: ${fail.reason}.`);
  if (saved) emailPaymentFailed(saved, fail.reason);
  return saved;
}

/* ---------------- Refunds across several payments ---------------- */

/** The card payments of a booking that money can be given back from: newest first (extra payments, then the main one) */
export function cardParts(b: Booking) {
  const parts: { intentId: string; amountPence: number }[] = [];
  if (b.payment?.provider === "stripe" && b.payment.intentId && b.paymentStatus !== "voided") parts.push({ intentId: b.payment.intentId, amountPence: b.payment.amountPence });
  for (const x of b.extraPayments ?? []) parts.push({ intentId: x.intentId, amountPence: x.amountPence });
  return parts.reverse();
}

/** Save one refund on the booking, so it's never given twice (other fields may change meanwhile) */
async function recordRefundPart(ref: string, part: NonNullable<Booking["refundedParts"]>[number]) {
  for (let i = 0; i < 6; i++) {
    const row = await readBooking(ref);
    if (!row) return;
    if (row.booking.refundedParts?.some((p) => p.refundId === part.refundId)) return;
    const next = { ...row.booking, refundedParts: [...(row.booking.refundedParts ?? []), part] };
    const { data } = await db().from("bookings").update({ data: next }).eq("id", ref).eq("updated_at", row.updatedAt).select("id");
    if (data?.length) return;
  }
  console.warn("[payments] couldn't record refund part", ref, part.refundId);
}

/**
 * Give back `amountPence` of a booking's card payments, spread over its payments (newest first).
 * `key` names this refund: running it again only refunds what is still missing for that key.
 * Returns the Stripe refunds made, and whether any is still pending at the bank.
 */
export async function refundAcross(ref: string, amountPence: number, key: string, meta: Record<string, string> = {}, attempt = 0): Promise<{ ok: true; ids: string[]; pending: string[] } | { ok: false; error: string }> {
  const ids: string[] = [];
  const pending: string[] = [];
  for (let guard = 0; guard < 10; guard++) {
    const b = (await readBooking(ref))?.booking;
    if (!b) return { ok: false, error: "Booking not found." };
    const done = (b.refundedParts ?? []).filter((p) => p.key === key).reduce((n, p) => n + p.amountPence, 0);
    const missing = amountPence - done;
    if (missing <= 0) return { ok: true, ids, pending };
    const back = (id: string) => (b.refundedParts ?? []).filter((p) => p.intentId === id).reduce((n, p) => n + p.amountPence, 0);
    const part = cardParts(b).find((p) => p.amountPence - back(p.intentId) > 0);
    if (!part) return { ok: false, error: `Only ${(done / 100).toFixed(2)} of ${(amountPence / 100).toFixed(2)} could be refunded: nothing else was paid by card.` };
    const amount = Math.min(missing, part.amountPence - back(part.intentId));
    try {
      const re = await stripe().refunds.create({ payment_intent: part.intentId, amount, metadata: { booking_ref: ref, key, ...meta } }, { idempotencyKey: `${key}-${part.intentId}-${done}-${attempt}` });
      if (re.status === "failed" || re.status === "canceled") throw new Error(`Refund ${re.status}${re.failure_reason ? `: ${re.failure_reason.replace(/_/g, " ")}` : ""}`);
      await recordRefundPart(ref, { key, intentId: part.intentId, amountPence: amount, refundId: re.id, at: new Date().toISOString() });
      await ledgerStatus(part.intentId, back(part.intentId) + amount >= part.amountPence ? "refunded" : "partially_refunded");
      ids.push(re.id);
      if (re.status !== "succeeded") pending.push(re.id);
    } catch (e) {
      return { ok: false, error: e instanceof Error ? clean(e.message) : "Stripe refused the refund" };
    }
  }
  return { ok: false, error: "The refund couldn't be finished. Please check it in Stripe." };
}

type RefundRow = { id: string; booking_ref: string; amount_pence: number; original_pence: number; status: string; attempts: number; provider: string };

async function settleRefund(id: string, status: "completed" | "failed", note: string) {
  const { error } = await db().rpc("update_refund", {
    p_id: id,
    p_status: status,
    p_reference: status === "completed" ? note : null,
    p_failure: status === "failed" ? note.slice(0, 300) : null,
    p_actor: { id: "stripe", role: "system", name: "Stripe" },
  });
  if (error && !/refund_already_completed|bad_transition/.test(error.message)) throw new Error(error.message);
}

/**
 * Pay back a cancelled booking's refund through Stripe (to the card that paid).
 * Completed straight away when Stripe confirms; otherwise it stays pending and the webhook finishes it.
 */
export async function stripeRefund(ref: string): Promise<"completed" | "pending" | "failed" | "skipped"> {
  const row = await readBooking(ref);
  const b = row?.booking;
  if (!b || !cardParts(b).length) return "skipped";
  const { data } = await db().from("refunds").select("id, booking_ref, amount_pence, original_pence, status, attempts, provider").eq("booking_ref", ref).maybeSingle();
  const r = data as RefundRow | null;
  if (!r || r.status === "completed" || r.amount_pence <= 0) return "skipped";
  const out = await refundAcross(ref, r.amount_pence, `refund-${r.id}`, { refund_id: r.id }, r.attempts);
  if (!out.ok) {
    await settleRefund(r.id, "failed", out.error);
    emailRefundFailed(b, r.id, r.amount_pence, out.error, r.attempts);
    return "failed";
  }
  if (out.pending.length) {
    await db().from("refunds").update({ provider_refund_id: out.pending[0], provider: "stripe" }).eq("id", r.id);
    return "pending";
  }
  const reference = out.ids.join(", ") || "refunded";
  await settleRefund(r.id, "completed", reference);
  const after = (await readBooking(ref))?.booking ?? b;
  emailRefundCompleted(after, r.id, r.amount_pence, reference);
  return "completed";
}

/**
 * Before the 4-hour cutoff: ask Stripe directly whether this visit was paid after all (a webhook may be late).
 * Returns "paid", "processing" (Stripe is still working on it — don't cancel yet) or "unpaid".
 */
export async function reconcile(ref: string): Promise<"paid" | "processing" | "unpaid"> {
  const row = await readBooking(ref);
  const b = row?.booking;
  if (!b) return "unpaid";
  if (b.paymentStatus === "paid") return "paid";
  const intents = new Set<string>();
  if (b.payment?.intentId) intents.add(b.payment.intentId);
  try {
    const { data } = await db().from("payments").select("stripe_payment_intent_id").eq("booking_ref", ref).in("kind", ["initial", "recurring", "pay_now"]);
    (data ?? []).forEach((r) => r.stripe_payment_intent_id && intents.add(r.stripe_payment_intent_id as string));
  } catch {
    /* table not installed */
  }
  let processing = false;
  for (const id of intents) {
    const pi = await stripe().paymentIntents.retrieve(id);
    if (pi.metadata?.booking_ref !== ref) continue;
    if (pi.status === "succeeded") {
      await markPaid(pi);
      return "paid";
    }
    if (pi.status === "processing") processing = true;
  }
  return processing ? "processing" : "unpaid";
}

/* ---------------- Webhook ---------------- */

/** Everything Stripe tells us afterwards about bookings. Each handler is safe to run more than once. */
export async function handleStripeEvent(event: Stripe.Event) {
  switch (event.type) {
    case "payment_intent.succeeded":
      if (event.data.object.metadata?.kind === "hours_topup") {
        const { applyTopUp } = await import("@/lib/hours-server");
        await applyTopUp(event.data.object);
      } else await markPaid(event.data.object);
      break;
    case "payment_intent.payment_failed":
    case "payment_intent.requires_action": {
      // Off-session failures are saved by the charge itself (which also emails the customer). This only finishes a charge
      // that was interrupted while "processing" — a charge still running is left alone, or its result and email would be lost.
      const pi = event.data.object;
      const ref = pi.metadata?.booking_ref;
      const lpe = pi.last_payment_error;
      const action = event.type === "payment_intent.requires_action" || lpe?.code === "authentication_required" || lpe?.decline_code === "authentication_required";
      const reason = action ? "Your bank asked you to confirm this payment" : clean(lpe?.message ?? "The payment couldn't be taken");
      if (ref && pi.metadata.kind === "visit" && pi.metadata.pay_now !== "1") {
        const stuck = (x: Booking) => x.paymentStatus === "processing" && Date.now() - Date.parse(x.payment?.claimedAt ?? "") > STALE_MS;
        await savePayment(ref, (x) => (stuck(x) ? { paymentStatus: action ? "requires_action" : "failed", payment: { ...x.payment!, intentId: pi.id, failureReason: reason, needsAction: action || undefined } } : null), { failed: true, intent: pi.id, reason });
      }
      if (ref) await ledgerStatus(pi.id, action ? "requires_action" : "failed", { failure_code: pi.last_payment_error?.decline_code ?? pi.last_payment_error?.code ?? null, failure_message: reason });
      break;
    }
    case "payment_intent.processing":
      if (event.data.object.metadata?.booking_ref) await ledgerStatus(event.data.object.id, "processing");
      break;
    case "refund.updated":
    case "refund.failed": {
      const re = event.data.object;
      const id = re.metadata?.refund_id;
      if (!id) break;
      if (re.status === "succeeded") await settleRefund(id, "completed", re.id);
      else if (re.status === "failed" || re.status === "canceled") await settleRefund(id, "failed", `Refund ${re.status}${re.failure_reason ? `: ${re.failure_reason.replace(/_/g, " ")}` : ""}`);
      break;
    }
    case "setup_intent.succeeded": {
      const si = event.data.object;
      if (si.metadata?.ginnara_id) await finishCardSetup(si.metadata.ginnara_id, si.id).catch(() => undefined);
      break;
    }
  }
}
