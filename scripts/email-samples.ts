/**
 * Sends one sample of every email to the admin inbox (EMAIL_ADMIN) so you can check how they look.
 *   npm run email:samples
 * Uses made-up booking details; nothing in the database changes (except the email log).
 */
import type { Booking, BookingSeries } from "@/types";
import { brand } from "@/lib/email/notify";
import { adminInbox, sendEmail } from "@/lib/email/send";
import * as T from "@/lib/email/templates";

const run = Date.now();
const base = {
  ref: "GN-SAMPLE",
  serviceId: "svc-residential",
  serviceName: "Residential Cleaning",
  date: "2026-12-10",
  time: "10:00",
  address: { street: "12 Clapham Road", city: "London", postcode: "SW9 0JA", unit: "Flat 3" },
  notes: "",
  status: "confirmed",
  customerId: "sample",
  options: { bedrooms: 2, bathrooms: 1, propertyType: "flat", hours: 3, extras: [], frequency: "weekly", supplies: false, pets: false, access: "home" },
  pricing: { hours: 3, rate: 17, base: 51, extrasTotal: 0, extrasLines: [], suppliesFee: 0, frequencyDiscount: 0, serviceFee: 2.5, couponDiscount: 0, total: 53.5 },
  customer: { name: "Sample Customer", email: "", phone: "07700 900123" },
  accessNotes: "Key safe by the door, code 1234",
  createdAt: new Date().toISOString(),
  series: { id: "ser-SAMPLE", index: 0, frequency: "weekly" },
} as unknown as Booking;

(async () => {
  const to = adminInbox();
  if (!to) throw new Error("EMAIL_ADMIN is not set in .env.local");
  const br = await brand();
  const b = { ...base, customer: { ...base.customer, email: to } };
  const cancelledFull = { ...b, status: "cancelled", paymentStatus: "voided", refund: { status: "not_applicable", pct: 100, amountPence: 0, feePence: 0, provider: "manual" }, cancellation: { at: new Date().toISOString(), by: "customer", type: "one_off", hoursBefore: 72, prevStatus: "confirmed" } } as Booking;
  const cancelledPartial = { ...b, status: "cancelled", paymentStatus: "paid", payment: { amountPence: 5350, provider: "demo" }, refund: { status: "pending", pct: 50, amountPence: 2675, feePence: 2675, provider: "manual" }, cancellation: { at: new Date().toISOString(), by: "customer", type: "single_visit", hoursBefore: 12, prevStatus: "confirmed" } } as Booking;
  const cancelledFee = { ...b, status: "cancelled", paymentStatus: "paid", payment: { amountPence: 5350, provider: "demo" }, refund: { status: "not_applicable", pct: 0, amountPence: 0, feePence: 5350, provider: "manual" }, cancellation: { at: new Date().toISOString(), by: "customer", type: "one_off", hoursBefore: 2, prevStatus: "confirmed" } } as Booking;
  const series = { id: "ser-SAMPLE", frequency: "weekly", template: b } as unknown as BookingSeries;
  const planVisits = [cancelledPartial, { ...cancelledFull, date: "2026-12-17" }, { ...cancelledFull, date: "2026-12-24" }] as Booking[];

  const emails = [
    T.bookingReceived(b, br, 8),
    T.cleanerConfirmed({ ...b, proId: "p1" }, { id: "p1", name: "Maria Silva" }, br, 7),
    T.rescheduled({ ...b, date: "2026-12-11", time: "14:00", rescheduledFrom: { date: b.date, time: b.time } }, { date: b.date, time: b.time }, "retained", br),
    T.cancelled(cancelledFull, br),
    T.cancelled(cancelledPartial, br, { next: { ...b, date: "2026-12-17" } }),
    T.cancelled(cancelledFee, br),
    T.planCancelled(series, planVisits, br),
    T.refundCompleted(cancelledPartial, "sample", 2675, "BANK-REF-123", br),
    T.reminder(b, { name: "Maria Silva" }, br),
    T.passwordReset(to, "Sample", `${br.site}/forgot-password?token_hash=SAMPLE&type=recovery`, br),
    { ...T.adminNewBooking(b, br, 8), to },
    { ...T.adminNeedsPartner({ ...b, rescheduledFrom: { date: "2026-12-09", time: "10:00" } }, "Previous cleaner busy 09:00–12:00", br), to },
    { ...T.adminProApplication({ id: "p", name: "Maria Silva", email: "maria@example.com", phone: "07700 900456", postcode: "SW4 7AA", experience: "3+ years" }, br), to },
    { ...T.adminContact({ id: "c", name: "Sample Customer", email: "sample@example.com", topic: "Pricing & quotes", message: "Hi, do you clean ovens?" }, br), to },
    { ...T.adminAttention("sample", "Refund failed — GN-SAMPLE", [["Amount", "£26.75"], ["Reason", "Card expired"]], br), to },
  ];
  const only = process.argv[2]; // e.g. "admin" to send only the admin samples
  for (const e of emails.filter((x) => !only || x.subject.toLowerCase().includes(only.toLowerCase()))) {
    const res = await sendEmail({ ...e, key: `sample:${run}:${e.kind}:${e.subject}`, kind: "test", subject: `[Sample] ${e.subject}` });
    console.log(`${res === "sent" ? "✓" : "✗"} ${e.subject} — ${res}`);
    await new Promise((r) => setTimeout(r, 600)); // stay under Resend's 2 emails/second
  }
})().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
