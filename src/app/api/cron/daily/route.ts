import { chargeDue, completeFinished } from "@/lib/cancellation-server";
import { sendTomorrowReminders } from "@/lib/email/notify";
import { topUpAll } from "@/lib/series-server";

/**
 * Daily job (Vercel Cron calls it with "Authorization: Bearer <CRON_SECRET>"):
 * creates upcoming visits of repeat plans, runs the 24h charge (demo until Stripe),
 * marks finished cleans as completed and emails tomorrow's reminders. Safe to run more than once — nothing is done twice.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) return new Response("Unauthorized", { status: 401 });
  const visitsCreated = await topUpAll();
  const charged = await chargeDue();
  const completed = await completeFinished();
  const reminders = await sendTomorrowReminders();
  return Response.json({ ok: true, visitsCreated, charged, completed, reminders });
}
