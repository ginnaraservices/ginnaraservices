import "server-only";
import type Stripe from "stripe";
import type { Booking, BookingSeries } from "@/types";
import type { BookingDraft } from "@/lib/bookings";
import { supabaseAdmin } from "@/lib/supabase/server";
import { stripe } from "@/lib/stripe";
import { createBookingFor } from "@/lib/booking-server";
import { notifyAdmins } from "@/lib/cancellation-server";
import { cardOf, defaultCard, idOf, makeDefault, notify, STALE_MS, stripeCustomerFor } from "@/lib/payments-server";
import { toPence } from "@/lib/policy";
import { consentText } from "@/lib/payment-terms";
import { emailBookingCreated } from "@/lib/email/notify";
import { FREQ_NAME } from "@/lib/series";

/*
 * Checkout: the customer pays the first visit (or the one-off clean) before the booking exists.
 * 1. startCheckout: checks the booking (price, area, time) without saving it, stores the details on a payments row
 *    and creates a PaymentIntent that also saves the card for later visits (setup_future_usage: off_session).
 * 2. The browser confirms the payment with Stripe (bank checks happen there).
 * 3. finishCheckout (browser) or the webhook (if the browser was closed) creates the booking — once.
 *    If the payment went through but the booking can't be created, the payment is refunded automatically.
 */

type Fail = { ok: false; error: string };
const db = () => supabaseAdmin();
const UUID = /^[0-9a-f-]{36}$/;

type CheckoutRow = { id: string; customer_id: string; booking_ref: string | null; status: string; amount_pence: number; stripe_payment_intent_id: string | null; checkout: { draft: BookingDraft } | null; consent: { at: string; text: string } | null; updated_at: string };

/** Step 1: check the booking and create the payment. `useSaved`: pay with the card already saved (no card form). */
export async function startCheckout(customerId: string, draft: BookingDraft, opts: { consent: boolean; useSaved: boolean }): Promise<{ ok: true; paymentId: string; clientSecret: string; amountPence: number; savedCard: boolean } | Fail> {
  const check = await createBookingFor(customerId, draft, false, { dryRun: true });
  if (!check.ok) return check;
  const repeat = !!check.booking.series;
  if (!opts.consent) return { ok: false, error: repeat ? "Please agree to the automatic payments for your later cleanings." : "Please agree to the payment terms." };
  const cus = await stripeCustomerFor(customerId, true);
  if (!cus) return { ok: false, error: "We couldn't find your customer profile. Please sign out and in again." };
  const pm = opts.useSaved ? defaultCard(cus) : undefined;
  if (opts.useSaved && !pm) return { ok: false, error: "No saved card found. Please enter your card." };
  const amount = toPence(check.booking.pricing.total);
  const consent = { at: new Date().toISOString(), text: consentText(repeat) };
  const { data: row, error } = await db()
    .from("payments")
    .insert({ customer_id: customerId, kind: "initial", status: "requires_payment", amount_pence: amount, stripe_customer_id: cus.id, checkout: { draft }, consent })
    .select("id")
    .single();
  if (error || !row) return { ok: false, error: "Payments aren't set up yet (database update 0008 is missing). Please try again later." };
  const pi = await stripe().paymentIntents.create(
    {
      amount,
      currency: "gbp",
      customer: cus.id,
      setup_future_usage: "off_session",
      allowed_payment_method_types: ["card"],
      ...(pm ? { payment_method: pm } : {}),
      description: `${check.booking.serviceName} · ${check.booking.date} ${check.booking.time}${repeat ? " · first cleaning of plan" : ""}`,
      metadata: { kind: "checkout", payment_id: row.id, customer_id: customerId },
    },
    { idempotencyKey: `checkout-${row.id}` },
  );
  await db().from("payments").update({ stripe_payment_intent_id: pi.id, stripe_payment_method_id: pm ?? null }).eq("id", row.id);
  return { ok: true, paymentId: row.id, clientSecret: pi.client_secret!, amountPence: amount, savedCard: !!pm };
}

async function readCheckout(id: string) {
  if (!UUID.test(id)) return null;
  const { data } = await db().from("payments").select("id, customer_id, booking_ref, status, amount_pence, stripe_payment_intent_id, checkout, consent, updated_at").eq("id", id).eq("kind", "initial").maybeSingle();
  return (data as CheckoutRow | null) ?? null;
}

async function bookingOf(ref: string) {
  const { data } = await db().from("bookings").select("data").eq("id", ref).maybeSingle();
  return (data?.data as Booking | undefined) ?? null;
}

/**
 * Step 3: the payment went through — create the booking (once). Called by the browser (`customerId` must match)
 * and by the webhook. Safe if both arrive together or either is repeated.
 */
export async function finishCheckout(paymentId: string, customerId?: string): Promise<{ ok: true; booking: Booking } | { ok: false; error: string; pending?: boolean }> {
  const row = await readCheckout(paymentId);
  if (!row || (customerId && row.customer_id !== customerId)) return { ok: false, error: "Payment not found." };
  if (row.booking_ref) {
    const b = await bookingOf(row.booking_ref);
    if (b) return { ok: true, booking: b };
  }
  if (row.status === "refunded") return { ok: false, error: "This payment was refunded because the booking couldn't be completed. Please book again." };
  if (!row.stripe_payment_intent_id || !row.checkout?.draft) return { ok: false, error: "Payment not found." };
  const pi = await stripe().paymentIntents.retrieve(row.stripe_payment_intent_id, { expand: ["payment_method"] });
  if (pi.metadata?.payment_id !== row.id || pi.metadata?.customer_id !== row.customer_id) return { ok: false, error: "This payment doesn't match your booking." };
  if (pi.status === "processing") return { ok: false, pending: true, error: "Your payment is being processed. Your booking will appear in your account as soon as it's confirmed." };
  if (pi.status === "canceled") await db().from("payments").update({ status: "canceled" }).eq("id", row.id).is("booking_ref", null);
  if (pi.status !== "succeeded") return { ok: false, error: "The payment hasn't gone through. Please try again." };

  // Only one caller creates the booking: claim the row (a claim older than STALE_MS is treated as abandoned)
  const staleBefore = new Date(Date.now() - STALE_MS).toISOString();
  const { data: claimed } = await db()
    .from("payments")
    .update({ status: "processing" })
    .eq("id", row.id)
    .is("booking_ref", null)
    .or(`status.in.(requires_payment,failed,requires_action),and(status.eq.processing,updated_at.lt.${staleBefore})`)
    .select("id");
  if (!claimed?.length) {
    // Someone else is creating it right now — wait briefly for the result
    for (let i = 0; i < 8; i++) {
      await new Promise((r) => setTimeout(r, 750));
      const again = await readCheckout(paymentId);
      if (again?.booking_ref) {
        const b = await bookingOf(again.booking_ref);
        if (b) return { ok: true, booking: b };
      }
      if (again?.status === "refunded") return { ok: false, error: "This payment was refunded because the booking couldn't be completed. Please book again." };
    }
    return { ok: false, pending: true, error: "Your booking is being confirmed. It will appear in your account in a moment." };
  }

  const pm = pi.payment_method as Stripe.PaymentMethod | null;
  const card = pm ? cardOf(pm) : null;
  const created = await createBookingFor(row.customer_id, row.checkout.draft, false, {
    paid: { intentId: pi.id, amountPence: pi.amount, cardLabel: card?.label, consent: row.consent ?? { at: new Date().toISOString(), text: consentText(false) } },
  });
  if (!created.ok) {
    // Never keep money for a booking that doesn't exist
    const re = await stripe().refunds.create({ payment_intent: pi.id, metadata: { payment_id: row.id, reason: "booking_failed" } }, { idempotencyKey: `checkout-refund-${row.id}` });
    await db().from("payments").update({ status: "refunded", failure_message: `Booking not created: ${created.error}`.slice(0, 300) }).eq("id", row.id);
    await notify("Checkout refunded", `A payment of £${(pi.amount / 100).toFixed(2)} was refunded automatically (${re.id}) because the booking couldn't be created: ${created.error}`);
    return { ok: false, error: `${created.error} Your payment of £${(pi.amount / 100).toFixed(2)} has been refunded.` };
  }
  const booking = created.booking;
  await db()
    .from("payments")
    .update({ status: "succeeded", booking_ref: booking.ref, series_id: booking.series?.id ?? null, paid_at: new Date().toISOString(), stripe_payment_method_id: pm?.id ?? null, card_label: card?.label ?? null })
    .eq("id", row.id);
  await db().from("payment_attempts").upsert({ payment_id: row.id, booking_ref: booking.ref, customer_id: row.customer_id, kind: "checkout", attempt_no: 1, stripe_payment_intent_id: pi.id, status: "succeeded" }, { onConflict: "booking_ref,kind,attempt_no", ignoreDuplicates: true });
  await db()
    .from("booking_events")
    .insert({ booking_ref: booking.ref, customer_id: row.customer_id, kind: "charged", new_date: booking.date, new_time: booking.time, partner_outcome: "none", actor_role: "system", actor_name: "Stripe", details: { amount_pence: pi.amount, provider: "stripe", intent: pi.id, checkout: true } });

  // Save the card for the later visits (also shown on the plan's upcoming visits)
  if (pm) {
    const cus = await stripeCustomerFor(row.customer_id);
    if (cus && idOf(pm.customer) === cus.id) await makeDefault(row.customer_id, cus, pm.id, { chargeOutstanding: false }).catch((e) => console.warn("[checkout] save card", e));
  }
  try {
    await notifyAdmins(
      "New booking",
      booking.series
        ? `${booking.customer.name} booked ${booking.serviceName} (${FREQ_NAME[booking.options.frequency as BookingSeries["frequency"]].toLowerCase()}) starting ${booking.date} at ${booking.time} (${booking.ref}) — first cleaning paid, ${created.visits} visits created, each needs a cleaner.`
        : `${booking.customer.name} booked and paid ${booking.serviceName} for ${booking.date} at ${booking.time} (${booking.ref}).`,
    );
    emailBookingCreated(booking, created.visits);
  } catch {
    /* the booking is saved — a missed notification mustn't look like a failure */
  }
  return { ok: true, booking: (await bookingOf(booking.ref)) ?? booking };
}

/** Webhook: a checkout payment finished (or failed) at Stripe */
export async function handleCheckoutEvent(event: Stripe.Event) {
  if (!event.type.startsWith("payment_intent.")) return false;
  const pi = event.data.object as Stripe.PaymentIntent;
  if (pi.metadata?.kind !== "checkout" || !pi.metadata.payment_id) return false;
  if (event.type === "payment_intent.succeeded") {
    const r = await finishCheckout(pi.metadata.payment_id);
    if (!r.ok && r.pending) throw new Error("checkout still being created"); // Stripe retries later
  } else if (event.type === "payment_intent.payment_failed") {
    await db()
      .from("payments")
      .update({ status: "failed", failure_code: pi.last_payment_error?.decline_code ?? pi.last_payment_error?.code ?? null, failure_message: pi.last_payment_error?.message ?? "Payment failed" })
      .eq("id", pi.metadata.payment_id)
      .is("booking_ref", null);
  }
  return true;
}

/** Hourly safety net: a checkout that was paid but whose booking was never created (browser closed, webhook missed) */
export async function recoverCheckouts() {
  const since = new Date(Date.now() - 86_400_000).toISOString();
  const before = new Date(Date.now() - STALE_MS).toISOString();
  const { data } = await db().from("payments").select("id").eq("kind", "initial").is("booking_ref", null).in("status", ["requires_payment", "processing"]).gte("created_at", since).lt("updated_at", before);
  let n = 0;
  for (const r of data ?? []) {
    const res = await finishCheckout(r.id as string).catch(() => null);
    if (res?.ok) n++;
  }
  return n;
}
