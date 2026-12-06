import "server-only";
import { cancelUnpaid, chargeDue } from "@/lib/cancellation-server";
import { recoverCheckouts } from "@/lib/checkout-server";
import { stripeOn } from "@/lib/stripe";

/**
 * Everything payments need on a schedule (run hourly — see supabase/cron-payments.sql). Safe to run at any time and
 * more than once: each step only acts on bookings in the right state and every charge has an idempotency key.
 * 1. Paid checkouts whose booking wasn't created yet (browser closed) are completed.
 * 2. Visits starting within 24h are charged; failed ones are retried at 12h and 6h (PAYMENT_RETRY_HOURS).
 * 3. Visits still unpaid 4h before the start are cancelled (only that visit).
 */
export async function runPaymentJobs() {
  const recovered = stripeOn() ? await recoverCheckouts().catch((e) => (console.error("[payments] recover", e), 0)) : 0;
  const charged = await chargeDue();
  const cancelledUnpaid = stripeOn() ? (await cancelUnpaid()).length : 0;
  return { recovered, charged, cancelledUnpaid };
}
