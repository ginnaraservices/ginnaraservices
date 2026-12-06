import { loadStripe, type Stripe } from "@stripe/stripe-js";

let promise: Promise<Stripe | null> | null = null;

/** Stripe.js in the browser (null when card payments aren't set up) */
export const stripeKey = () => process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY ?? "";
export function getStripe() {
  if (!stripeKey()) return null;
  promise ??= loadStripe(stripeKey());
  return promise;
}
