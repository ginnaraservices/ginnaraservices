/**
 * Cancellation & refund tests.
 *   npm run test:cancellation
 * Part 1 checks the refund policy maths (pure, no database).
 * Part 2 runs the real server cancellation code against Supabase with throw-away qa.* test data,
 * then deletes it. Never prints passwords or keys.
 */
import { createClient } from "@supabase/supabase-js";
import { randomBytes } from "node:crypto";
import type { Booking, BookingSeries, Service } from "@/types";
import { refundPctFor, endTime, settle } from "@/lib/policy";
import { cancelOne, completeFinished, cancelPlan, previewPlan, setRefundStatus, type Actor } from "@/lib/cancellation-server";
import { createBookingFor, rescheduleFor } from "@/lib/booking-server";
import { readBooking } from "@/lib/booking-change";
import { emptyDraft } from "@/lib/bookings";
import { defaultOptions } from "@/lib/pricing";
import { topUpSeries } from "@/lib/series-server";

const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!, { auth: { persistSession: false } });
// Tests never send real emails
delete process.env.RESEND_API_KEY;
let failures = 0;
function check(label: string, pass: boolean, detail = "") {
  if (!pass) failures++;
  console.log(`  ${pass ? "✓" : "✗"} ${label}${detail ? ` — ${detail}` : ""}`);
}

/* ---------------- Part 1: policy maths ---------------- */
function part1() {
  console.log("\nRefund policy (time before the clean → refund %)");
  const H = 3_600_000;
  const cases: [string, number, number][] = [
    ["48 hours", 48 * H, 100],
    ["30 hours", 30 * H, 100],
    ["25 hours", 25 * H, 100],
    ["24 hours and 1 minute", 24 * H + 60_000, 100],
    ["exactly 24 hours", 24 * H, 50],
    ["23 hours", 23 * H, 50],
    ["20 hours", 20 * H, 50],
    ["12 hours", 12 * H, 50],
    ["5 hours", 5 * H, 50],
    ["exactly 4 hours", 4 * H, 50],
    ["3 hours 59 minutes", 4 * H - 60_000, 0],
    ["3 hours", 3 * H, 0],
    ["1 hour", 1 * H, 0],
    ["15 minutes", 15 * 60_000, 0],
  ];
  for (const [label, ms, want] of cases) check(`${label} → ${want}%`, refundPctFor(ms / H) === want, `got ${refundPctFor(ms / H)}%`);

  // Scenarios A–F from the brief: £100 paid, clean on 10 Dec 2026 at 10:00 (UK time)
  console.log("\n£100 paid, clean 10 Dec 10:00 — scenarios A–F");
  const paid = { date: "2026-12-10", time: "10:00", pricing: { total: 100 }, paymentStatus: "paid", payment: { amountPence: 10000, provider: "demo" } } as unknown as Booking;
  const at = (iso: string) => new Date(iso).getTime(); // December = GMT, so UTC == UK time
  const scen: [string, string, number, number][] = [
    ["A — 8 Dec 10:00 (48h)", "2026-12-08T10:00:00Z", 10000, 0],
    ["B — 9 Dec 09:00 (25h)", "2026-12-09T09:00:00Z", 10000, 0],
    ["C — 9 Dec 11:00 (23h)", "2026-12-09T11:00:00Z", 5000, 5000],
    ["D — 10 Dec 05:00 (5h)", "2026-12-10T05:00:00Z", 5000, 5000],
    ["E — 10 Dec 06:00 (exactly 4h)", "2026-12-10T06:00:00Z", 5000, 5000],
    ["F — 10 Dec 07:00 (3h)", "2026-12-10T07:00:00Z", 0, 10000],
    ["exactly 24h — 9 Dec 10:00", "2026-12-09T10:00:00Z", 5000, 5000],
  ];
  for (const [label, now, refund, fee] of scen) {
    const s = settle(paid, { now: at(now) });
    check(`${label}: refund £${refund / 100}, fee £${fee / 100}`, s.refundPence === refund && s.feePence === fee, `got £${s.refundPence / 100} / £${s.feePence / 100}`);
  }

  console.log("\nNot charged yet (card is charged 24h before)");
  const unpaid = { ...paid, paymentStatus: "authorised", payment: undefined } as Booking;
  const early = settle(unpaid, { now: at("2026-12-08T10:00:00Z") });
  check("cancel 48h before → free, nothing charged", early.outcome === "free" && early.chargeNowPence === 0 && early.paymentAfter === "voided");
  const late = settle(unpaid, { now: at("2026-12-09T20:00:00Z") });
  check("cancel 14h before, not charged yet → only the 50% fee is charged", late.outcome === "fee_charged" && late.chargeNowPence === 5000 && late.refundPence === 0);
  const failed = settle({ ...unpaid, paymentStatus: "failed" } as Booking, { now: at("2026-12-10T08:00:00Z") });
  check("payment failed → never charged later, fee recorded as uncollected", failed.outcome === "fee_uncollected" && failed.chargeNowPence === 0);
  const odd = settle({ ...paid, pricing: { total: 36.5 }, payment: { amountPence: 3650, provider: "demo" } } as unknown as Booking, { now: at("2026-12-09T20:00:00Z") });
  check("£36.50 at 50% → £18.25 + £18.25 (whole pence)", odd.refundPence === 1825 && odd.feePence === 1825);
  const override = settle(paid, { now: at("2026-12-10T09:00:00Z"), fullRefund: true });
  check("admin full refund override → 100% even 1h before", override.refundPence === 10000);
}

/* ---------------- Part 2: real cancellations against the database ---------------- */
const pad = (n: number) => String(n).padStart(2, "0");
function ukAhead(hours: number) {
  const d = new Date(Date.now() + hours * 3_600_000);
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(d).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${pad(Math.floor(Number(p.minute) / 30) * 30)}` };
}

async function part2() {
  console.log("\nDatabase: cancelling bookings and plans");
  const mkUser = async (email: string, type: string) => {
    const { data, error } = await db.auth.admin.createUser({ email, password: `Qa-${randomBytes(12).toString("base64url")}!1`, email_confirm: true, user_metadata: { account_type: type } });
    if (error) throw new Error(error.message);
    return data.user!.id;
  };
  const tag = randomBytes(3).toString("hex");
  const custId = await mkUser(`qa.cx-${tag}@example.com`, "customer");
  const otherId = await mkUser(`qa.cx2-${tag}@example.com`, "customer");
  const proId = await mkUser(`qa.cxpro-${tag}@example.com`, "pro");
  const refs: string[] = [];
  const seriesIds: string[] = [];
  const me: Actor = { id: custId, role: "customer", name: "QA Customer" };
  const address = { postcode: "SW4 7AA", street: "1 QA Street", city: "London", unit: "" };
  let n = 0;
  const make = async (hoursAhead: number, extra: Partial<Booking> = {}) => {
    const ref = `GN-QC${tag.slice(0, 2).toUpperCase()}${pad(n++)}`.slice(0, 9);
    const { date, time } = hoursAhead < 0 ? { date: "2026-01-05", time: "10:00" } : ukAhead(hoursAhead);
    const b = { ref, serviceId: "svc-residential", serviceName: "Regular cleaning", date, time, address, notes: "", status: "confirmed", customerId: custId, proId,
      pricing: { hours: 2, rate: 20, base: 40, extrasTotal: 0, extrasLines: [], suppliesFee: 0, frequencyDiscount: 0, serviceFee: 0, couponDiscount: 0, total: 40 },
      options: { bedrooms: 1, bathrooms: 1, propertyType: "flat", hours: 2, extras: [], frequency: "once", supplies: false, pets: false, access: "home" },
      customer: { name: "QA Customer", email: "qa@example.com", phone: "07700 900000" }, createdAt: new Date().toISOString(), ...extra } as Booking;
    const { error } = await db.from("bookings").insert({ id: ref, data: b });
    if (error) throw new Error(error.message);
    refs.push(ref);
    return ref;
  };
  const get = async (ref: string) => (await db.from("bookings").select("data").eq("id", ref).single()).data!.data as Booking;
  const refundsFor = async (ref: string) => (await db.from("refunds").select("*").eq("booking_ref", ref)).data ?? [];
  const paid = { paymentStatus: "paid" as const, payment: { amountPence: 4000, provider: "demo" as const } };

  try {
    // One-off, 48h ahead, not charged yet → free
    const r1 = await make(48);
    const c1 = await cancelOne(r1, me, { customerId: custId });
    const b1 = await get(r1);
    check("48h before, not charged → free cancellation", c1.ok && b1.status === "cancelled" && b1.paymentStatus === "voided" && b1.refund?.status === "not_applicable" && (await refundsFor(r1)).length === 0);
    check("partner released from the cancelled booking", !b1.proId && b1.cancellation?.prevProId === proId);
    const notices = (await db.from("partner_notices").select("id").eq("pro_id", proId)).data ?? [];
    check("partner notified", notices.length >= 1);
    const ev = (await db.from("booking_events").select("kind, details").eq("booking_ref", r1)).data ?? [];
    check("audit record written", ev.some((e) => e.kind === "cancelled" && (e.details as { refund_pct?: number })?.refund_pct === 100));

    // Paid, 30h ahead → 100% refund pending
    const r2 = await make(30, paid);
    await cancelOne(r2, me, { customerId: custId });
    const b2 = await get(r2);
    const rf2 = await refundsFor(r2);
    check("30h before, paid → £40 refund pending (not shown as refunded)", rf2.length === 1 && rf2[0].amount_pence === 4000 && rf2[0].status === "pending" && b2.paymentStatus === "paid" && b2.refund?.status === "pending");

    // Paid, 10h ahead → 50%
    const r3 = await make(10, paid);
    await cancelOne(r3, me, { customerId: custId });
    const rf3 = await refundsFor(r3);
    check("10h before, paid → 50% refund £20, fee £20", rf3.length === 1 && rf3[0].amount_pence === 2000 && rf3[0].fee_pence === 2000);

    // Not charged yet, 10h ahead → only the fee is charged
    const r4 = await make(10);
    const c4 = await cancelOne(r4, me, { customerId: custId });
    const b4 = await get(r4);
    check("10h before, not charged yet → fee £20 charged, no refund", c4.ok && b4.payment?.amountPence === 2000 && (await refundsFor(r4)).length === 0);

    // Paid, 2h ahead → no refund
    const r5 = await make(2.5, paid);
    await cancelOne(r5, me, { customerId: custId });
    const b5 = await get(r5);
    check("2h before, paid → no refund, £40 kept", (await refundsFor(r5)).length === 0 && b5.refund?.feePence === 4000);

    // Rejections
    const r6 = await make(-1, { status: "completed" });
    const c6 = await cancelOne(r6, me, { customerId: custId });
    check("completed booking can't be cancelled", !c6.ok && (await get(r6)).status === "completed");
    const r7 = await make(48);
    const c7 = await cancelOne(r7, { id: otherId, role: "customer", name: "Other" }, { customerId: otherId });
    check("another customer's booking can't be cancelled", !c7.ok && (await get(r7)).status === "confirmed");
    const c7b = await cancelOne(r7, me, { customerId: custId });
    const c7c = await cancelOne(r7, me, { customerId: custId });
    check("already cancelled booking can't be cancelled again", c7b.ok && !c7c.ok);

    // Two cancellations at the same moment → one wins, one refund
    const r8 = await make(30, paid);
    const both = await Promise.all([cancelOne(r8, me, { customerId: custId }), cancelOne(r8, { id: "admin", role: "admin", name: "QA Admin" }, {})]);
    check("two simultaneous cancellations → exactly one succeeds", both.filter((x) => x.ok).length === 1, both.map((x) => (x.ok ? "ok" : x.code)).join(", "));
    check("…and only one refund record", (await refundsFor(r8)).length === 1);

    // Refund settling
    const rid = (await refundsFor(r2))[0].id as string;
    const admin: Actor = { id: "qa-admin", role: "admin", name: "QA Admin", staffRole: "owner" };
    const fail1 = await setRefundStatus(rid, "failed", admin, "Card expired");
    const bf = await get(r2);
    check("failed refund is shown as failed, never as refunded", fail1.ok && bf.refund?.status === "failed" && bf.paymentStatus === "paid");
    const retry = await setRefundStatus(rid, "pending", admin);
    check("failed refund can be retried", retry.ok && retry.refund.attempts === 2);
    const done = await setRefundStatus(rid, "completed", admin, "BANK-REF-1");
    const bd = await get(r2);
    check("completed refund updates the booking", done.ok && bd.paymentStatus === "refunded" && bd.refund?.status === "completed");
    const again = await setRefundStatus(rid, "pending", admin);
    check("completed refund can't be changed again (no double refund)", !again.ok);

    // Weekly plan: 2 completed, 1 cancelled individually, 3 upcoming (1 paid)
    const sid = `ser-QA${tag}`;
    seriesIds.push(sid);
    const series = { id: sid, customerId: custId, frequency: "weekly", anchorDate: ukAhead(-2 * 168 + 48).date, anchorIndex: 0, time: "10:00", lastIndex: 5, active: true, template: {}, createdAt: new Date().toISOString() } as unknown as BookingSeries;
    await db.from("booking_series").insert({ id: sid, data: series });
    const sv = (i: number, extra: Partial<Booking>) => ({ series: { id: sid, index: i, frequency: "weekly" as const }, ...extra });
    const done1 = await make(-1, sv(0, { status: "completed" }));
    const done2 = await make(-1, sv(1, { status: "completed" }));
    const v2 = await make(26, sv(2, paid));
    const v3 = await make(26 + 168, sv(3, {}));
    const v4 = await make(26 + 336, sv(4, {}));
    const v5 = await make(26 + 504, sv(5, {}));

    const wrongPlan = await cancelOne(v3, me, { customerId: custId, seriesId: "ser-OTHER" });
    check("visit can't be cancelled through a different plan", !wrongPlan.ok);
    const one = await cancelOne(v3, me, { customerId: custId, seriesId: sid });
    const planAfterOne = (await db.from("booking_series").select("active").eq("id", sid).single()).data!;
    check("cancelling ONE visit keeps the plan active", one.ok && planAfterOne.active === true && (await get(v4)).status === "confirmed" && (await get(v2)).status === "confirmed");

    const preview = await previewPlan(sid, { customerId: custId });
    check("plan preview lists only upcoming visits", preview.ok && preview.rows.length === 3, preview.ok ? `${preview.rows.length} rows` : "");

    const [p1, p2] = await Promise.all([cancelPlan(sid, me, { customerId: custId, reason: "Moving house" }), cancelPlan(sid, { id: "admin", role: "admin", name: "QA Admin" }, {})]);
    const cancelledTotal = (p1.ok ? p1.cancelled.length : 0) + (p2.ok ? p2.cancelled.length : 0);
    check("whole plan cancelled (customer + admin at once) → each visit cancelled once", cancelledTotal === 3, `${cancelledTotal} cancelled`);
    const s2 = (await db.from("booking_series").select("data, active").eq("id", sid).single()).data!;
    check("plan is stopped", s2.active === false);
    check("completed visits untouched", (await get(done1)).status === "completed" && (await get(done2)).status === "completed");
    const bv3 = await get(v3);
    check("visit cancelled earlier keeps its own cancellation", bv3.cancellation?.type === "single_visit");
    const bv2 = await get(v2);
    const bv5 = await get(v5);
    check("paid visit refunded on its own (100%, 26h ahead)", bv2.status === "cancelled" && bv2.cancellation?.type === "plan" && (await refundsFor(v2)).length === 1 && (await refundsFor(v2))[0].amount_pence === 4000);
    check("unpaid visits cancelled without any charge", bv5.status === "cancelled" && bv5.paymentStatus === "voided" && (await refundsFor(v5)).length === 0);
    const topped = await topUpSeries(s2.data as BookingSeries);
    check("no new visits are created for a cancelled plan", topped.length === 0);
    const rerun = await cancelPlan(sid, me, { customerId: custId });
    check("running the plan cancellation again changes nothing", rerun.ok && rerun.cancelled.length === 0);
    const otherPlan = await cancelPlan(sid, { id: otherId, role: "customer", name: "Other" }, { customerId: otherId });
    check("another customer can't cancel this plan", !otherPlan.ok);

    // Finished cleans become "completed" on their own
    const ended = await make(-1);
    const noCleaner = await make(-1, { proId: undefined });
    const running = await make(-1, ukAhead(-1)); // started an hour ago, 2h long
    const future = await make(50);
    const othersClean = await make(-1, { customerId: otherId });
    check("one finished clean is completed", (await completeFinished({ customerId: custId })) === 1 && (await get(ended)).status === "completed");
    check("no cleaner / still running / future / other customer stay confirmed", (await Promise.all([noCleaner, running, future, othersClean].map(get))).every((b) => b.status === "confirmed"));
    check("running it again changes nothing", (await completeFinished({ customerId: custId })) === 0);
    check("end time 10:30 + 2.5h = 13:00, 22:00 + 3h = 01:00", endTime("10:30", 2.5) === "13:00" && endTime("22:00", 3) === "01:00");

    // Admin: cancel and refund a clean after it started (cleaner didn't turn up)
    const boss: Actor = { id: "qa-admin", role: "admin", name: "QA Admin", staffRole: "owner" };
    const missed = await make(-1, { ...paid, status: "completed" });
    check("customer still can't cancel a finished clean", !(await cancelOne(missed, me, { customerId: custId })).ok && (await get(missed)).status === "completed");
    const late = await cancelOne(missed, boss, { fullRefund: true, afterStart: true, reason: "Cleaner didn't turn up" });
    const lateRf = await refundsFor(missed);
    check("admin refunds a finished clean in full", late.ok && (await get(missed)).status === "cancelled" && lateRf.length === 1 && lateRf[0].amount_pence === 4000);
    check("…but only once", !(await cancelOne(missed, boss, { fullRefund: true, afterStart: true })).ok && (await refundsFor(missed)).length === 1);
    const nobodyHome = await make(-1, paid);
    await cancelOne(nobodyHome, boss, { afterStart: true, reason: "Nobody home" });
    check("admin cancels a started clean without a refund", (await get(nobodyHome)).refund?.feePence === 4000 && (await refundsFor(nobodyHome)).length === 0);

    // Admin: phone booking for a customer
    const profile = { id: custId, name: "QA Customer", firstName: "QA", lastName: "Customer", email: "qa@example.com", phone: "07700 900000", password: "", addresses: [], createdAt: new Date().toISOString(), marketing: false, smsReminders: true, status: "active" };
    await db.from("customers").upsert({ id: custId, data: profile });
    const svc = ((await db.from("services").select("data")).data ?? []).map((r) => r.data as Service).find((x) => x.active && x.kind === "cleaning" && x.bookingMode !== "quote" && !x.packages?.length && x.allowsFrequency)!;
    const soon = ukAhead(6);
    const draft = { ...emptyDraft(), serviceSlug: svc.slug, address, options: { ...defaultOptions(svc), frequency: "once" as const }, ...soon, equipmentConfirmed: true };
    const online = await createBookingFor(custId, draft);
    check("online booking 6h ahead is refused", !online.ok);
    const phone = await createBookingFor(custId, draft, true);
    if (phone.ok) refs.push(phone.booking.ref);
    check("phone booking 6h ahead is saved with the real price", phone.ok && phone.booking.customerId === custId && phone.booking.pricing.total > 0 && (await get(phone.booking.ref)).status === "pending", phone.ok ? "" : phone.error);
    check("phone booking in the past is refused", !(await createBookingFor(custId, { ...draft, date: "2026-01-05" }, true)).ok);
    check("phone booking outside the covered areas is refused", !(await createBookingFor(custId, { ...draft, address: { ...address, postcode: "AB10 1AB" } }, true)).ok);

    // Admin: move a booking inside the customer's 24h limit
    if (phone.ok) {
      const ref = phone.booking.ref;
      const read = async () => (await readBooking(ref))!;
      const moved = await rescheduleFor(await read(), ukAhead(80).date, "11:00", "Customer phoned", "one", { id: "qa-admin", role: "owner", name: "QA Admin" });
      const after = await get(ref);
      check("admin moves a booking 6h before it starts", moved.ok && after.time === "11:00" && after.date === ukAhead(80).date && after.pricing.total === phone.booking.pricing.total, moved.ok ? "" : moved.error);
      const log = (await db.from("booking_events").select("kind, actor_role").eq("booking_ref", ref)).data ?? [];
      check("the history says an admin moved it", log.some((e) => e.kind === "rescheduled" && e.actor_role === "owner"));
      check("moving to the same time is refused", !(await rescheduleFor(await read(), after.date, "11:00", "", "one", boss)).ok);
      await cancelOne(ref, boss, {});
      check("a cancelled booking can't be moved", !(await rescheduleFor(await read(), after.date, "12:00", "", "one", boss)).ok);
    }
  } finally {
    await db.from("bookings").delete().in("id", refs);
    if (seriesIds.length) await db.from("booking_series").delete().in("id", seriesIds);
    await db.from("partner_notices").delete().eq("pro_id", proId);
    await db.from("customers").delete().eq("id", custId);
    for (const id of [custId, otherId, proId]) {
      await db.from("profiles").delete().eq("id", id);
      await db.auth.admin.deleteUser(id);
    }
    const { data: notes } = await db.from("notifications").select("id, data");
    const qa = (notes ?? []).filter((x) => /QA Customer|QA Admin|ser-QA/.test(JSON.stringify(x.data))).map((x) => x.id);
    if (qa.length) await db.from("notifications").delete().in("id", qa);
  }
}

(async () => {
  part1();
  await part2();
  console.log(failures ? `\n${failures} check(s) FAILED` : "\nAll cancellation checks passed.");
  process.exit(failures ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
