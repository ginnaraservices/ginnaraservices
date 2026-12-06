import { runPaymentJobs } from "@/lib/payment-jobs";

/**
 * Hourly payment job (Supabase Cron → see supabase/cron-payments.sql), called with "Authorization: Bearer <CRON_SECRET>":
 * charges visits 24h before, retries failed charges, and cancels visits still unpaid 4h before. Safe to run more than once.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) return new Response("Unauthorized", { status: 401 });
  return Response.json({ ok: true, ...(await runPaymentJobs()) });
}
export const POST = GET;
