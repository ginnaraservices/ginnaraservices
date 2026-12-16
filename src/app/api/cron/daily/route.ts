import { completeFinished } from "@/lib/cancellation-server";
import { runPaymentJobs } from "@/lib/payment-jobs";
import { sendTomorrowReminders } from "@/lib/email/notify";
import { topUpAll } from "@/lib/series-server";
import { interviewReminders, purgeOldDocuments } from "@/lib/applications-server";

/**
 * Daily job (Vercel Cron calls it with "Authorization: Bearer <CRON_SECRET>"):
 * creates upcoming visits of repeat plans, charges saved cards for cleans starting within 24h,
 * marks finished cleans as completed, emails tomorrow's reminders
 * sends cleaner interview reminders, and deletes the documents of cleaner applications rejected or failed more than 90 days ago. Safe to run more than once — nothing is done twice.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) return new Response("Unauthorized", { status: 401 });
  const visitsCreated = await topUpAll();
  const payments = await runPaymentJobs();
  const completed = await completeFinished();
  const reminders = await sendTomorrowReminders();
  const oldDocumentsDeleted = await purgeOldDocuments().catch(() => 0);
  const interviewRemindersSent = await interviewReminders().catch(() => 0);
  return Response.json({ ok: true, visitsCreated, ...payments, completed, reminders, oldDocumentsDeleted, interviewRemindersSent });
}
