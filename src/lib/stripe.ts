import "server-only";
import Stripe from "stripe";

let client: Stripe | null = null;

/** Stripe is used when a secret key is set; without one, payments stay in demo mode. */
export const stripeOn = () => !!process.env.STRIPE_SECRET_KEY;

export function stripe() {
  if (!client) client = new Stripe(process.env.STRIPE_SECRET_KEY as string, { maxNetworkRetries: 2 });
  return client;
}
