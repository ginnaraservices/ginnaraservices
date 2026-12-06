import type Stripe from "stripe";
import { stripe } from "@/lib/stripe";
import { claimEvent, handleStripeEvent, releaseEvent } from "@/lib/payments-server";
import { handleCheckoutEvent } from "@/lib/checkout-server";

/**
 * Stripe calls this after payments and refunds finish (Stripe Dashboard → Developers → Webhooks).
 * Events: payment_intent.succeeded, payment_intent.payment_failed, payment_intent.requires_action, payment_intent.processing,
 * refund.updated, refund.failed, setup_intent.succeeded. A repeated delivery of the same event is ignored.
 * The signature proves the call really came from Stripe; anything else is rejected.
 */
export async function POST(request: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  const signature = request.headers.get("stripe-signature");
  if (!secret || !process.env.STRIPE_SECRET_KEY) return new Response("Stripe isn't set up", { status: 503 });
  if (!signature) return new Response("Missing signature", { status: 400 });
  const body = await request.text();
  let event: Stripe.Event;
  try {
    event = stripe().webhooks.constructEvent(body, signature, secret);
  } catch {
    return new Response("Bad signature", { status: 400 });
  }
  if (!(await claimEvent(event.id, event.type))) return Response.json({ received: true, duplicate: true });
  try {
    if (!(await handleCheckoutEvent(event))) await handleStripeEvent(event);
  } catch (e) {
    console.error("stripe webhook", event.type, event.id, e);
    await releaseEvent(event.id); // so Stripe's retry is handled
    return new Response("Failed", { status: 500 }); // Stripe retries later
  }
  return Response.json({ received: true });
}
