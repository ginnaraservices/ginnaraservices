"use server";

import type { Booking } from "@/types";
import type { BookingDraft } from "@/lib/bookings";
import { currentUser, supabaseAdmin } from "@/lib/supabase/server";
import { finishCheckout, startCheckout } from "@/lib/checkout-server";
import { finishCardSetup, finishPayNow, savedCard, startCardSetup, startPayNow, type CardInfo } from "@/lib/payments-server";
import { stripeOn } from "@/lib/stripe";

type Fail = { ok: false; error: string };
const msg = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong. Please try again.");

async function customer() {
  const user = await currentUser();
  return user?.role === "customer" ? user : null;
}

/** The card saved on the signed-in customer's account (null = none yet). `on` is false while Stripe isn't connected. */
export async function myCardAction(): Promise<{ ok: true; on: boolean; card: CardInfo | null } | Fail> {
  if (!stripeOn()) return { ok: true, on: false, card: null };
  const user = await customer();
  if (!user) return { ok: false, error: "Please sign in." };
  try {
    return { ok: true, on: true, card: await savedCard(user.id) };
  } catch (e) {
    return { ok: false, error: msg(e) };
  }
}

/** Start entering a card (the browser shows Stripe's card form with this secret) */
export async function startCardSetupAction(): Promise<{ ok: true; clientSecret: string } | Fail> {
  if (!stripeOn()) return { ok: false, error: "Card payments aren't switched on yet." };
  const user = await customer();
  if (!user) return { ok: false, error: "Please sign in with a customer account." };
  try {
    return { ok: true, clientSecret: await startCardSetup(user.id) };
  } catch (e) {
    return { ok: false, error: msg(e) };
  }
}

/** Save the card the browser just confirmed as the card for all upcoming cleanings */
export async function saveCardAction(setupIntentId: string): Promise<{ ok: true; card: CardInfo } | Fail> {
  const user = await customer();
  if (!user || !stripeOn()) return { ok: false, error: "Please sign in." };
  try {
    return { ok: true, card: await finishCardSetup(user.id, String(setupIntentId)) };
  } catch (e) {
    return { ok: false, error: msg(e) };
  }
}

/** Pay a failed charge (or an uncollected cancellation fee) yourself */
export async function payNowStartAction(ref: string): Promise<{ ok: true; clientSecret: string; amountPence: number } | Fail> {
  const user = await customer();
  if (!user || !stripeOn()) return { ok: false, error: "Please sign in." };
  try {
    return await startPayNow(String(ref), user.id);
  } catch (e) {
    return { ok: false, error: msg(e) };
  }
}

export async function payNowFinishAction(ref: string, paymentIntentId: string): Promise<{ ok: true; booking: Booking } | Fail> {
  const user = await customer();
  if (!user || !stripeOn()) return { ok: false, error: "Please sign in." };
  try {
    return await finishPayNow(String(ref), user.id, String(paymentIntentId));
  } catch (e) {
    return { ok: false, error: msg(e) };
  }
}

/* ---------------- Checkout: pay the first cleaning ---------------- */

/** Check the booking and create the first payment. `consent`: the customer ticked the automatic-payments box. */
export async function startCheckoutAction(draft: BookingDraft, consent: boolean, useSaved: boolean) {
  if (!stripeOn()) return { ok: false as const, error: "Card payments aren't switched on yet." };
  const user = await customer();
  if (!user) return { ok: false as const, error: "Please sign in with a customer account to book." };
  try {
    return await startCheckout(user.id, draft, { consent: !!consent, useSaved: !!useSaved });
  } catch (e) {
    return { ok: false as const, error: msg(e) };
  }
}

/** After the browser confirmed the payment: create the booking (checked with Stripe first) */
export async function finishCheckoutAction(paymentId: string) {
  const user = await customer();
  if (!user) return { ok: false as const, error: "Please sign in." };
  try {
    return await finishCheckout(String(paymentId), user.id);
  } catch (e) {
    return { ok: false as const, error: msg(e) };
  }
}

/* ---------------- Payment history ---------------- */

export type PaymentRecord = {
  id: string;
  bookingRef?: string;
  kind: "initial" | "recurring" | "pay_now" | "fee";
  status: string;
  amountPence: number;
  card?: string;
  failure?: string;
  paidAt?: string;
  createdAt: string;
  intentId?: string;
};

/** The signed-in customer's own payments (newest first) */
export async function myPaymentsAction(): Promise<{ ok: true; payments: PaymentRecord[] } | Fail> {
  const user = await customer();
  if (!user) return { ok: false, error: "Please sign in." };
  const { data, error } = await supabaseAdmin()
    .from("payments")
    .select("id, booking_ref, kind, status, amount_pence, card_label, failure_message, paid_at, created_at")
    .eq("customer_id", user.id)
    .neq("status", "requires_payment")
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) return { ok: true, payments: [] };
  return {
    ok: true,
    payments: (data ?? []).map((r) => ({ id: r.id, bookingRef: r.booking_ref ?? undefined, kind: r.kind, status: r.status, amountPence: r.amount_pence, card: r.card_label ?? undefined, failure: r.failure_message ?? undefined, paidAt: r.paid_at ?? undefined, createdAt: r.created_at })),
  };
}
