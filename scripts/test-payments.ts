/**
 * Card payment tests (Stripe TEST mode — no real money).
 *   npm run test:payments
 * Runs the real server payment code against the Stripe sandbox and Supabase with throw-away qa.* data
 * (customers @example.com), then deletes it. Refuses to run with a live Stripe key. Never prints keys.
 */
import { createClient } from "@supabase/supabase-js";
import { randomBytes } from "node:crypto";
import type Stripe from "stripe";
import type { Booking, Coupon, Service } from "@/types";
import { stripe } from "@/lib/stripe";
import { chargeBooking, finishCardSetup, finishPayNow, savedCard, startCardSetup, startPayNow, stripeCustomerFor, stripeRefund } from "@/lib/payments-server";
import { cancelOne, cancelUnpaid, chargeDue, setRefundStatus, type Actor } from "@/lib/cancellation-server";
import { createBookingFor, rescheduleFor } from "@/lib/booking-server";
import { finishCheckout, startCheckout } from "@/lib/checkout-server";
import { runPaymentJobs } from "@/lib/payment-jobs";
import { emptyDraft, type BookingDraft } from "@/lib/bookings";
import { defaultOptions } from "@/lib/pricing";
import { CHARGE_BEFORE_HOURS, londonTime, retryHours, toPence } from "@/lib/policy";

if (!process.env.STRIPE_SECRET_KEY?.startsWith("sk_test_")) {
  console.error("test:payments only runs with a Stripe TEST secret key (sk_test_…).");
  process.exit(1);
}
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!, { auth: { persistSession: false } });
delete process.env.RESEND_API_KEY; // never send real emails
process.env.STRIPE_WEBHOOK_SECRET = `whsec_qa_${randomBytes(8).toString("hex")}`;

let failures = 0;
function check(label: string, pass: boolean, detail = "") {
  if (!pass) failures++;
  console.log(`  ${pass ? "✓" : "✗"} ${label}${detail ? ` — ${detail}` : ""}`);
}
const section = (t: string) => console.log(`\n${t}`);

const pad = (n: number) => String(n).padStart(2, "0");
function ukAhead(hours: number) {
  const d = new Date(Date.now() + hours * 3_600_000);
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(d).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${pad(Math.floor(Number(p.minute) / 30) * 30)}` };
}
const secretId = (s: string) => s.split("_secret_")[0];

(async () => {
  const tag = randomBytes(3).toString("hex");
  const users: string[] = [];
  const refs: string[] = [];
  const seriesIds: string[] = [];
  const couponIds: string[] = [];
  const stripeCustomers: string[] = [];
  const eventIds: string[] = [];
  const address = { postcode: "SW4 7AA", street: "1 QA Street", city: "London", unit: "" };

  const mkCustomer = async (name: string) => {
    const email = `qa.pay-${name.toLowerCase()}-${tag}@example.com`;
    const { data, error } = await db.auth.admin.createUser({ email, password: `Qa-${randomBytes(12).toString("base64url")}!1`, email_confirm: true, user_metadata: { account_type: "customer" } });
    if (error) throw new Error(error.message);
    const id = data.user!.id;
    users.push(id);
    await db.from("customers").upsert({ id, data: { id, name: `QA Pay ${name}`, firstName: "QA", lastName: name, email, phone: "07700 900000", password: "", addresses: [], createdAt: new Date().toISOString(), marketing: false, smsReminders: true, status: "active" } });
    return id;
  };
  /** Save a card the way the browser does: SetupIntent confirmed with a Stripe test card */
  const saveCard = async (customerId: string, pm: string) => {
    const secret = await startCardSetup(customerId);
    const si = await stripe().setupIntents.confirm(secretId(secret), { payment_method: pm });
    await finishCardSetup(customerId, si.id);
    const cus = await stripeCustomerFor(customerId);
    if (cus && !stripeCustomers.includes(cus.id)) stripeCustomers.push(cus.id);
    return si;
  };
  let n = 0;
  const make = async (customerId: string, hoursAhead: number, extra: Partial<Booking> = {}) => {
    const ref = `GN-QP${tag.slice(0, 2).toUpperCase()}${pad(n++)}`.slice(0, 9);
    const { date, time } = hoursAhead < 0 ? { date: "2026-01-05", time: "10:00" } : ukAhead(hoursAhead);
    const b = {
      ref,
      serviceId: "svc-residential",
      serviceName: "Regular cleaning",
      date,
      time,
      address,
      notes: "",
      status: "confirmed",
      customerId,
      pricing: { hours: 2, rate: 20, base: 40, extrasTotal: 0, extrasLines: [], suppliesFee: 0, frequencyDiscount: 0, serviceFee: 0, couponDiscount: 0, total: 40 },
      options: { bedrooms: 1, bathrooms: 1, propertyType: "flat", hours: 2, extras: [], frequency: "once", supplies: false, pets: false, access: "home" },
      customer: { name: "QA Pay", email: "qa.pay@example.com", phone: "07700 900000" },
      billing: "stripe",
      paymentStatus: "authorised",
      createdAt: new Date().toISOString(),
      ...extra,
    } as Booking;
    const { error } = await db.from("bookings").insert({ id: ref, data: b });
    if (error) throw new Error(error.message);
    refs.push(ref);
    return ref;
  };
  const get = async (ref: string) => (await db.from("bookings").select("data").eq("id", ref).single()).data!.data as Booking;
  const setData = async (ref: string, patch: Partial<Booking>) =>
    db
      .from("bookings")
      .update({ data: { ...(await get(ref)), ...patch } })
      .eq("id", ref);
  const refundRows = async (ref: string) => (await db.from("refunds").select("*").eq("booking_ref", ref)).data ?? [];
  const intentsFor = async (customerId: string, ref: string) => {
    const cus = await stripeCustomerFor(customerId);
    return cus ? (await stripe().paymentIntents.list({ customer: cus.id, limit: 100 })).data.filter((p) => p.metadata?.booking_ref === ref) : [];
  };
  const stripeRefundsOf = async (pi?: string) => (pi ? (await stripe().refunds.list({ payment_intent: pi, limit: 10 })).data : []);
  const boss: Actor = { id: "qa-admin", role: "admin", name: "QA Admin", staffRole: "owner" };

  try {
    const ann = await mkCustomer("Ann"); // good card (Visa 4242)
    const ben = await mkCustomer("Ben"); // card that is declined when charged
    const cat = await mkCustomer("Cat"); // card whose bank asks for confirmation
    const dan = await mkCustomer("Dan"); // no card
    const meAnn: Actor = { id: ann, role: "customer", name: "QA Pay Ann" };
    void finishCardSetup;

    /* ---------- Webhook helper ---------- */
    const { POST } = await import("@/app/api/stripe/webhook/route");
    const send = async (event: object, secret = process.env.STRIPE_WEBHOOK_SECRET!) => {
      const payload = JSON.stringify(event);
      const header = stripe().webhooks.generateTestHeaderString({ payload, secret });
      return POST(new Request("http://localhost/api/stripe/webhook", { method: "POST", body: payload, headers: { "stripe-signature": header, "content-type": "application/json" } }));
    };
    const evt = (type: string, object: object, id = `evt_qa_${randomBytes(6).toString("hex")}`) => {
      eventIds.push(id);
      return { id, object: "event", type, api_version: "2026-11-18", created: Math.floor(Date.now() / 1000), livemode: false, data: { object }, pending_webhooks: 0, request: null };
    };
    const ledgerOf = async (ref: string) => (await db.from("payments").select("*").eq("booking_ref", ref).order("created_at")).data ?? [];
    const attemptsOf = async (ref: string) => (await db.from("payment_attempts").select("*").eq("booking_ref", ref).order("attempt_no")).data ?? [];
    const planVisits = async (seriesId: string) => {
      const v = ((await db.from("bookings").select("data").eq("data->series->>id", seriesId)).data ?? []).map((r) => r.data as Booking).sort((a, b) => a.series!.index - b.series!.index);
      v.forEach((x) => !refs.includes(x.ref) && refs.push(x.ref));
      return v;
    };
    /** Pay at checkout the way the browser does: create the payment, confirm it with a Stripe test card, finish */
    const checkout = async (customerId: string, d: BookingDraft, pm: string | null, useSaved = false): Promise<{ ok: true; booking: Booking; paymentId: string; intentId: string } | { ok: false; error: string; paymentId?: string; intentId?: string }> => {
      const st = await startCheckout(customerId, d, { consent: true, useSaved });
      if (!st.ok) return { ok: false as const, error: st.error };
      try {
        await stripe().paymentIntents.confirm(secretId(st.clientSecret), pm ? { payment_method: pm } : {});
      } catch (e) {
        return { ok: false as const, error: (e as Error).message, paymentId: st.paymentId };
      }
      const fin = await finishCheckout(st.paymentId, customerId);
      if (fin.ok) {
        if (!refs.includes(fin.booking.ref)) refs.push(fin.booking.ref);
        if (fin.booking.series && !seriesIds.includes(fin.booking.series.id)) seriesIds.push(fin.booking.series.id);
        const cus = await stripeCustomerFor(customerId);
        if (cus && !stripeCustomers.includes(cus.id)) stripeCustomers.push(cus.id);
      }
      return { ...fin, paymentId: st.paymentId, intentId: secretId(st.clientSecret) };
    };

    /* ---------- 1. Pay at checkout (one-off) ---------- */
    section("1. One-off cleaning: paid in full at checkout");
    const svc = ((await db.from("services").select("data")).data ?? []).map((r) => r.data as Service).find((x) => x.active && x.kind === "cleaning" && x.bookingMode !== "quote" && !x.packages?.length && x.allowsFrequency)!;
    const draft: BookingDraft = { ...emptyDraft(), serviceSlug: svc.slug, address, options: { ...defaultOptions(svc), frequency: "once" }, ...ukAhead(30), equipmentConfirmed: true };
    const noPay = await createBookingFor(dan, draft);
    check("online booking without paying is refused", !noPay.ok && /pay for your first/i.test(noPay.error), noPay.ok ? "" : noPay.error);
    const noConsent = await startCheckout(ann, draft, { consent: false, useSaved: false });
    check("checkout without agreeing to the payment terms is refused", !noConsent.ok);
    const one = await checkout(ann, draft, "pm_card_visa");
    const bOne = one.ok ? await get(one.booking.ref) : null;
    check("booking created and marked Paid", one.ok && bOne?.paymentStatus === "paid" && bOne.payment?.intentId === one.intentId && bOne.payment?.kind === "initial", one.ok ? bOne?.paymentStatus : one.error);
    const piOne = one.ok ? await stripe().paymentIntents.retrieve(one.intentId!) : null;
    check("Stripe charged exactly the booking total", !!piOne && piOne.status === "succeeded" && piOne.amount === toPence(bOne!.pricing.total), `${piOne?.amount}p`);
    check("payment terms the customer agreed to are kept on the booking", !!bOne?.consent?.text && !!bOne.consent.at);
    const rowOne = one.ok ? (await ledgerOf(one.booking.ref))[0] : null;
    check("payments row: initial, succeeded, linked to the booking", rowOne?.kind === "initial" && rowOne?.status === "succeeded" && rowOne?.stripe_payment_intent_id === one.intentId && !!rowOne?.paid_at);
    check("payment attempt recorded", one.ok && (await attemptsOf(one.booking.ref)).some((a) => a.status === "succeeded"));
    check("the card is saved for later (Visa 4242)", (await savedCard(ann))?.last4 === "4242");
    const again = one.ok ? await finishCheckout(one.paymentId!, ann) : null;
    check("finishing the same checkout again returns the same booking", !!again?.ok && one.ok && again.booking.ref === one.booking.ref);
    const notMineCo = one.ok ? await finishCheckout(one.paymentId!, ben) : null;
    check("another customer can't finish Ann's checkout", !!notMineCo && !notMineCo.ok);

    section("1b. Two finishes at the same moment (browser + webhook) → one booking");
    const st2 = await startCheckout(ann, { ...draft, ...ukAhead(54) }, { consent: true, useSaved: false });
    if (st2.ok) {
      await stripe().paymentIntents.confirm(secretId(st2.clientSecret), { payment_method: "pm_card_visa" });
      const pi2 = await stripe().paymentIntents.retrieve(secretId(st2.clientSecret));
      const [fa, fb, fc] = await Promise.all([finishCheckout(st2.paymentId, ann), finishCheckout(st2.paymentId), send(evt("payment_intent.succeeded", pi2))]);
      const made = ((await db.from("bookings").select("id").eq("data->payment->>intentId", pi2.id)).data ?? []).map((r) => r.id as string);
      made.forEach((r) => !refs.includes(r) && refs.push(r));
      check("exactly one booking for one payment", made.length === 1 && fa.ok && fb.ok && fa.booking.ref === fb.booking.ref, `${made.length} booking(s), webhook ${fc.status}`);
    } else check("checkout started", false, st2.error);

    section("1c. Browser closed after paying → the webhook creates the booking");
    const st3 = await startCheckout(ann, { ...draft, ...ukAhead(78) }, { consent: true, useSaved: true });
    check("paying with the saved card (no card form)", st3.ok && st3.savedCard);
    if (st3.ok) {
      await stripe().paymentIntents.confirm(secretId(st3.clientSecret));
      const pi3 = await stripe().paymentIntents.retrieve(secretId(st3.clientSecret));
      const w = await send(evt("payment_intent.succeeded", pi3));
      const row3 = (await db.from("payments").select("booking_ref, status").eq("id", st3.paymentId).single()).data;
      if (row3?.booking_ref) refs.push(row3.booking_ref as string);
      check("webhook created the booking and it is Paid", w.status === 200 && !!row3?.booking_ref && (await get(row3.booking_ref as string)).paymentStatus === "paid", row3?.status);
    }

    section("1d. Card declined at checkout → no booking");
    const before = (await db.from("bookings").select("id", { count: "exact", head: true }).eq("customer_id", ann)).count ?? 0;
    const declined = await checkout(ann, { ...draft, ...ukAhead(102) }, "pm_card_chargeDeclined");
    const after = (await db.from("bookings").select("id", { count: "exact", head: true }).eq("customer_id", ann)).count ?? 0;
    check("payment refused, no booking created", !declined.ok && after === before, declined.ok ? "" : declined.error);
    if (!declined.ok && "paymentId" in declined && declined.paymentId) {
      const fin = await finishCheckout(declined.paymentId, ann);
      check("finishing a declined checkout creates nothing", !fin.ok && (await db.from("payments").select("booking_ref").eq("id", declined.paymentId).single()).data?.booking_ref === null);
    }

    /* ---------- 2. Plans: first visit paid at checkout, later visits 24h before ---------- */
    section("2. Weekly plan: first cleaning paid now, the rest charged 24h before each one");
    const weekly = await checkout(ann, { ...draft, ...ukAhead(30), options: { ...defaultOptions(svc), frequency: "weekly" } }, null, true);
    let weeklyVisits: Booking[] = [];
    if (weekly.ok) {
      weeklyVisits = await planVisits(weekly.booking.series!.id);
      const [v0, v1, v2] = weeklyVisits;
      check("first visit Paid", v0.paymentStatus === "paid" && v0.payment?.kind === "initial");
      check("later visits not charged yet, card shown", weeklyVisits.length > 2 && weeklyVisits.slice(1).every((v) => v.billing === "stripe" && (v.paymentStatus ?? "authorised") === "authorised" && v.card === "Visa •••• 4242" && !v.payment));
      check("visits are 7 days apart", (Date.parse(v1.date) - Date.parse(v0.date)) / 86_400_000 === 7);
      await setData(v1.ref, ukAhead(20));
      await chargeDue({ customerId: ann });
      check("visit 2 (now 20h away) charged automatically, its own price", (await get(v1.ref)).paymentStatus === "paid" && (await intentsFor(ann, v1.ref))[0]?.amount === toPence(v1.pricing.total));
      check(
        "…recorded as an automatic payment",
        (await ledgerOf(v1.ref)).some((r) => r.kind === "recurring" && r.status === "succeeded"),
      );
      check("visit 3 untouched", (await get(v2.ref)).paymentStatus !== "paid" && (await intentsFor(ann, v2.ref)).length === 0);
    } else check("weekly plan booked", false, weekly.error);

    section("2b. Every-2-weeks plan");
    const fort = await checkout(ann, { ...draft, ...ukAhead(126), options: { ...defaultOptions(svc), frequency: "fortnightly" } }, null, true);
    if (fort.ok) {
      const fv = await planVisits(fort.booking.series!.id);
      check("first paid, visits 14 days apart, later ones not charged", fv[0].paymentStatus === "paid" && (Date.parse(fv[1].date) - Date.parse(fv[0].date)) / 86_400_000 === 14 && fv.slice(1).every((v) => !v.payment));
    } else check("fortnightly plan booked", false, fort.error);

    /* ---------- 3. Phone booking within 24h ---------- */
    section("3. Admin books by phone");
    const phone = await createBookingFor(ann, { ...draft, ...ukAhead(6) }, true);
    if (phone.ok) refs.push(phone.booking.ref);
    const phonePi = phone.ok ? await intentsFor(ann, phone.booking.ref) : [];
    check("within 24h: charged straight away", phone.ok && phone.booking.paymentStatus === "paid" && phonePi.length === 1 && phonePi[0].amount === toPence(phone.booking.pricing.total), phone.ok ? phone.booking.paymentStatus : phone.error);
    const phoneDan = await createBookingFor(dan, { ...draft, ...ukAhead(40) }, true);
    if (phoneDan.ok) refs.push(phoneDan.booking.ref);
    check("customer without a card: saved as 'No card yet'", phoneDan.ok && phoneDan.booking.cardMissing === true && phoneDan.booking.paymentStatus !== "paid");

    /* ---------- 4. Automatic charge 24h before ---------- */
    section("4. Automatic charge 24h before");
    const due = await make(ann, 20);
    const later30 = await make(ann, 30);
    await chargeDue({ customerId: ann });
    const bDue = await get(due);
    const piDue = await intentsFor(ann, due);
    check("visit 20h ahead is charged £40", bDue.paymentStatus === "paid" && bDue.payment?.provider === "stripe" && piDue.length === 1 && piDue[0].amount === 4000 && piDue[0].status === "succeeded");
    check("payments + attempt rows written", (await ledgerOf(due)).length === 1 && (await attemptsOf(due)).length === 1);
    check("visit 30h ahead is not charged yet", (await get(later30)).paymentStatus === "authorised");
    await chargeDue({ customerId: ann });
    check("running the job again doesn't charge twice", (await intentsFor(ann, due)).length === 1 && (await ledgerOf(due)).length === 1);
    const race = await make(ann, 20);
    const both = await Promise.all([chargeBooking(race), chargeBooking(race), chargeDue({ customerId: ann }), runPaymentJobs()]);
    check("four charge runs at the same moment → one payment", (await intentsFor(ann, race)).length === 1 && (await get(race)).paymentStatus === "paid", JSON.stringify(both.slice(0, 2)));
    const legacy = await make(ann, 20, { billing: undefined });
    await chargeDue({ customerId: ann });
    check("old booking from before Stripe is never charged through Stripe", (await intentsFor(ann, legacy)).length === 0 && (await get(legacy)).payment?.provider === "demo");
    const odd = await make(ann, 20, { pricing: { ...(await get(due)).pricing, total: 36.5 } });
    await chargeBooking(odd);
    check("£36.50 is charged as exactly 3650p", (await intentsFor(ann, odd))[0]?.amount === 3650);
    const history = (await db.from("booking_events").select("kind, details").eq("booking_ref", due)).data ?? [];
    check(
      "the charge is in the booking history",
      history.some((e) => e.kind === "charged" && (e.details as { intent?: string })?.intent === bDue.payment?.intentId),
    );

    /* ---------- 5. Failures and retries ---------- */
    section("5. Card declined → customer told, retried at 12h and 6h");
    await saveCard(ben, "pm_card_chargeCustomerFail");
    const benRef = await make(ben, 20);
    await chargeDue({ customerId: ben });
    const bBen = await get(benRef);
    check("booking shows Payment failed with the reason", bBen.paymentStatus === "failed" && !!bBen.payment?.failureReason && bBen.payment?.tries === 1, bBen.payment?.failureReason);
    const alerts = async () => ((await db.from("notifications").select("data")).data ?? []).filter((r) => JSON.stringify(r.data).includes(benRef) && (r.data as { title: string }).title === "Payment failed").length;
    check("admin alerted + customer emailed (once)", (await alerts()) === 1);
    check("failed attempt recorded with Stripe's reason", (await attemptsOf(benRef)).some((a) => a.status === "failed" && !!a.failure_message) && (await ledgerOf(benRef)).some((r) => r.status === "failed"));
    await chargeDue({ customerId: ben });
    check("no retry before the 12h point", (await intentsFor(ben, benRef)).length === 1);
    await setData(benRef, ukAhead(11));
    await chargeDue({ customerId: ben });
    check("retried at 12h (attempt 2, still declined)", (await intentsFor(ben, benRef)).length === 2 && (await get(benRef)).payment?.tries === 2);
    await chargeDue({ customerId: ben });
    check("not retried again until 6h", (await intentsFor(ben, benRef)).length === 2);
    await setData(benRef, ukAhead(5));
    await chargeDue({ customerId: ben });
    await chargeDue({ customerId: ben });
    check("retried once at 6h (attempt 3), then stops", (await intentsFor(ben, benRef)).length === 3 && (await get(benRef)).payment?.tries === 3);
    check("customer is not emailed for every retry", (await alerts()) === 1);
    const lateTry = await make(ben, 3, { paymentStatus: "failed", payment: { amountPence: 4000, provider: "stripe", attempt: 3, tries: 3, failureReason: "declined" } });
    check("Pay now is closed after the 4h deadline", !(await startPayNow(lateTry, ben)).ok);

    section("5b. Retry succeeds after the customer's card works again");
    const benRetry = await make(ben, 20);
    await chargeDue({ customerId: ben });
    await setData(benRetry, ukAhead(11));
    const benCus = await stripeCustomerFor(ben);
    const goodPm = await stripe().paymentMethods.attach("pm_card_visa", { customer: benCus!.id });
    await stripe().customers.update(benCus!.id, { invoice_settings: { default_payment_method: goodPm.id } });
    await chargeDue({ customerId: ben });
    check("12h retry takes the payment", (await get(benRetry)).paymentStatus === "paid" && (await attemptsOf(benRetry)).map((a) => a.status).join(",") === "failed,succeeded");

    section("5c. Customer adds a new card → unpaid visits charged straight away");
    const benOwed = await make(ben, 18, { paymentStatus: "failed", payment: { amountPence: 4000, provider: "stripe", attempt: 1, tries: 1, failureReason: "declined" } });
    await saveCard(ben, "pm_card_mastercard");
    check("charged to the new card", (await get(benOwed)).paymentStatus === "paid" && (await get(benOwed)).card === "Mastercard •••• 4444");

    section("5d. Customer pays with Pay now");
    await saveCard(ben, "pm_card_chargeCustomerFail");
    const benPay = await make(ben, 20);
    await chargeDue({ customerId: ben });
    const notMine = await startPayNow(benPay, ann);
    check("another customer can't pay/see this booking", !notMine.ok);
    const pay = await startPayNow(benPay, ben);
    check("Pay now asks for the full price", pay.ok && pay.amountPence === 4000);
    if (pay.ok) {
      await stripe().paymentIntents.confirm(secretId(pay.clientSecret), { payment_method: "pm_card_visa" });
      const fin = await finishPayNow(benPay, ben, secretId(pay.clientSecret));
      check("after paying, the booking is Paid", fin.ok && (await get(benPay)).paymentStatus === "paid");
      check(
        "recorded as paid by the customer",
        (await ledgerOf(benPay)).some((r) => r.kind === "pay_now" && r.status === "succeeded"),
      );
      check("the new card becomes the saved card", (await savedCard(ben))?.last4 === "4242");
      const twice = await finishPayNow(benPay, ben, secretId(pay.clientSecret));
      check("finishing twice changes nothing", twice.ok && (await get(benPay)).payment?.intentId === secretId(pay.clientSecret));
      check("nothing more to pay", !(await startPayNow(benPay, ben)).ok);
    }

    /* ---------- 6. Bank asks the customer to confirm ---------- */
    section("6. Bank security check (card ending 3184)");
    const catCus = await stripeCustomerFor(cat, true);
    stripeCustomers.push(catCus!.id);
    const pm3ds = await stripe().paymentMethods.attach("pm_card_authenticationRequired", { customer: catCus!.id });
    await stripe().customers.update(catCus!.id, { invoice_settings: { default_payment_method: pm3ds.id } });
    const catRef = await make(cat, 20);
    await chargeDue({ customerId: cat });
    const bCat = await get(catRef);
    check("status 'Needs customer action'", bCat.paymentStatus === "requires_action" && bCat.payment?.needsAction === true, `${bCat.paymentStatus} ${bCat.payment?.failureReason}`);
    check(
      "ledger shows requires action",
      (await ledgerOf(catRef)).some((r) => r.status === "requires_action"),
    );
    const payCat = await startPayNow(catRef, cat);
    check("customer can confirm with Pay now", payCat.ok && payCat.amountPence === 4000);

    /* ---------- 7. The 4-hour deadline ---------- */
    section("7. Still unpaid 4h before → only that visit is cancelled");
    if (weeklyVisits.length > 3) {
      const v2 = weeklyVisits[2];
      await setData(v2.ref, { ...ukAhead(3), paymentStatus: "failed", payment: { amountPence: toPence(v2.pricing.total), provider: "stripe", attempt: 3, tries: 3, failureReason: "Your card was declined." } });
      await cancelUnpaid({ customerId: ann });
      const c2 = await get(v2.ref);
      check("the unpaid visit is cancelled with reason 'payment not received'", c2.status === "cancelled" && c2.cancellation?.reasonCode === "payment_not_received_before_cutoff" && c2.paymentStatus === "expired", `${c2.status} ${c2.paymentStatus}`);
      const rest = await planVisits(weekly.ok ? weekly.booking.series!.id : "");
      check(
        "the rest of the plan carries on",
        rest.filter((v) => v.ref !== v2.ref).every((v) => v.status !== "cancelled"),
      );
      const plan = (await db.from("booking_series").select("active").eq("id", v2.series!.id).single()).data;
      check("the plan itself stays active", plan?.active === true);
      check(
        "admin alerted",
        ((await db.from("notifications").select("data")).data ?? []).some((r) => JSON.stringify(r.data).includes(v2.ref) && (r.data as { title: string }).title === "Cancelled — not paid"),
      );
      // Paid AFTER it was cancelled (e.g. a late bank confirmation) → refunded automatically
      const latePi = await stripe().paymentIntents.create({ amount: toPence(v2.pricing.total), currency: "gbp", customer: (await stripeCustomerFor(ann))!.id, payment_method: "pm_card_visa", confirm: true, allowed_payment_method_types: ["card"], metadata: { booking_ref: v2.ref, kind: "visit", customer_id: ann } });
      await send(evt("payment_intent.succeeded", latePi));
      const lr = await stripeRefundsOf(latePi.id);
      check("paid after the cancellation → refunded automatically", lr.length === 1 && lr[0].amount === latePi.amount && (await get(v2.ref)).status === "cancelled");
    } else check("weekly plan available for the cutoff test", false);
    const noCardDue = await make(dan, 3);
    await cancelUnpaid({ customerId: dan });
    check("never charged + no card → cancelled", (await get(noCardDue)).status === "cancelled");
    const missed = await make(ann, 3);
    await cancelUnpaid({ customerId: ann });
    check("never charged but card works → last attempt charges it, kept", (await get(missed)).status !== "cancelled" && (await get(missed)).paymentStatus === "paid");
    const paidNear = await make(ann, 3, { paymentStatus: "paid", payment: { amountPence: 4000, provider: "stripe", intentId: "pi_qa_paid" } });
    await cancelUnpaid({ customerId: ann });
    check("already paid → kept", (await get(paidNear)).status !== "cancelled");
    const lateHook = await make(ann, 3, { paymentStatus: "failed", payment: { amountPence: 4000, provider: "stripe", attempt: 1, tries: 3, failureReason: "declined" } });
    const paidPi = await stripe().paymentIntents.create({ amount: 4000, currency: "gbp", customer: (await stripeCustomerFor(ann))!.id, payment_method: "pm_card_visa", confirm: true, allowed_payment_method_types: ["card"], metadata: { booking_ref: lateHook, kind: "visit", customer_id: ann } });
    await setData(lateHook, { payment: { amountPence: 4000, provider: "stripe", attempt: 1, tries: 3, intentId: paidPi.id, failureReason: "declined" } });
    await cancelUnpaid({ customerId: ann });
    check("paid at Stripe but webhook not arrived yet → checked with Stripe, kept as Paid", (await get(lateHook)).status !== "cancelled" && (await get(lateHook)).paymentStatus === "paid");
    const running = await make(ann, 3, { paymentStatus: "processing", payment: { amountPence: 4000, provider: "stripe", attempt: 1, claimedAt: new Date().toISOString() } });
    await cancelUnpaid({ customerId: ann });
    check("payment being processed right now → not cancelled", (await get(running)).status !== "cancelled");
    await cancelUnpaid({ customerId: dan });
    check("running the job twice is safe", (await refundRows(noCardDue)).length <= 1 && (await get(noCardDue)).status === "cancelled");

    /* ---------- 8. Reschedule ---------- */
    section("8. Reschedule");
    const mover = { id: "qa-admin", role: "admin", name: "QA Admin" };
    const rowOf = async (ref: string) => {
      const r = (await db.from("bookings").select("data, updated_at").eq("id", ref).single()).data!;
      return { booking: r.data as Booking, updatedAt: r.updated_at as string };
    };
    const farDate = ukAhead(24 * 5).date;
    const unpaidMove = await make(cat, 20, { paymentStatus: "failed", payment: { amountPence: 4000, provider: "stripe", attempt: 1, tries: 1, failureReason: "declined" } });
    const m1 = await rescheduleFor(await rowOf(unpaidMove), farDate, "10:00", "", "one", mover);
    const bm1 = await get(unpaidMove);
    check("unpaid visit moved >24h away → fresh payment cycle (charged 24h before the new time)", m1.ok && bm1.paymentStatus === "authorised" && bm1.payment?.tries === 0, m1.ok ? bm1.paymentStatus : m1.error);
    const paidMove = await make(ann, 20);
    await chargeBooking(paidMove);
    const m2 = await rescheduleFor(await rowOf(paidMove), farDate, "11:00", "", "one", mover);
    await chargeDue({ customerId: ann });
    check("paid visit moved → stays Paid, not charged again", m2.ok && (await get(paidMove)).paymentStatus === "paid" && (await intentsFor(ann, paidMove)).length === 1);
    const busyMove = await make(ann, 20, { paymentStatus: "processing", payment: { amountPence: 4000, provider: "stripe", attempt: 1, claimedAt: new Date().toISOString() } });
    check("can't move while the card is being charged", !(await rescheduleFor(await rowOf(busyMove), farDate, "12:00", "", "one", mover)).ok);

    /* ---------- 9. UK time ---------- */
    section("9. UK time and clock changes");
    check("summer time: 10:00 UK = 09:00 UTC", londonTime("2027-03-28", "10:00").toISOString() === "2027-03-28T09:00:00.000Z");
    check("winter time: 10:00 UK = 10:00 UTC", londonTime("2027-03-27", "10:00").toISOString() === "2027-03-27T10:00:00.000Z");
    check("autumn change handled", londonTime("2027-10-31", "10:00").toISOString() === "2027-10-31T10:00:00.000Z" && londonTime("2027-10-30", "10:00").toISOString() === "2027-10-30T09:00:00.000Z");
    check("charge moment across the spring change is 24 real hours before", londonTime("2027-03-28", "10:00").getTime() - CHARGE_BEFORE_HOURS * 3_600_000 === Date.parse("2027-03-27T09:00:00Z"));
    check("retry points default to 12h and 6h", retryHours().join(",") === "12,6");

    /* ---------- 10–13. Cancellations ---------- */
    section("10. Cancel more than 24h before → free");
    const free = await make(ann, 30);
    const cFree = await cancelOne(free, meAnn, { customerId: ann });
    const bFree = await get(free);
    check("cancelled, nothing charged, no refund", cFree.ok && bFree.paymentStatus === "voided" && (await intentsFor(ann, free)).length === 0 && (await refundRows(free)).length === 0, cFree.ok ? `${bFree.status} ${bFree.paymentStatus}` : cFree.message);

    section("11. Cancel 24h–4h before, already paid → 50% back to the card");
    const half = await make(ann, 20);
    await chargeBooking(half);
    const cHalf = await cancelOne(half, meAnn, { customerId: ann });
    const bHalf = await get(half);
    const rfHalf = await refundRows(half);
    const sHalf = await stripeRefundsOf(bHalf.payment?.intentId);
    check("£20 refunded through Stripe", cHalf.ok && sHalf.length === 1 && sHalf[0].amount === 2000 && sHalf[0].status === "succeeded");
    check("refund marked completed with the Stripe reference", rfHalf[0]?.status === "completed" && rfHalf[0]?.provider === "stripe" && rfHalf[0]?.provider_refund_id === sHalf[0]?.id);
    check("booking shows Part refunded", bHalf.paymentStatus === "partially_refunded" && bHalf.refund?.status === "completed");

    section("12. Cancel 24h–4h before, not charged yet → only the 50% fee");
    const fee = await make(ann, 20);
    const cFee = await cancelOne(fee, meAnn, { customerId: ann });
    const bFee = await get(fee);
    const piFee = await intentsFor(ann, fee);
    check("£20 fee charged to the saved card, nothing else", cFee.ok && piFee.length === 1 && piFee[0].amount === 2000 && piFee[0].metadata.kind === "fee" && bFee.paymentStatus === "paid" && bFee.payment?.intentId === piFee[0].id);
    check("no refund record", (await refundRows(fee)).length === 0);
    const feeFail = await make(cat, 20, { paymentStatus: "authorised" });
    await cancelOne(feeFail, { id: cat, role: "customer", name: "Cat" }, { customerId: cat });
    const bFeeFail = await get(feeFail);
    check("fee can't be taken → marked uncollected, customer can Pay now", bFeeFail.paymentStatus === "failed" && bFeeFail.cancellation?.feeUncollected === true && (await startPayNow(feeFail, cat)).ok);
    const payFee = await startPayNow(feeFail, cat);
    if (payFee.ok) {
      check("Pay now for the fee asks for £20 only", payFee.amountPence === 2000);
      await stripe().paymentIntents.confirm(secretId(payFee.clientSecret), { payment_method: "pm_card_visa" });
      const fin = await finishPayNow(feeFail, cat, secretId(payFee.clientSecret));
      check("fee paid → booking Paid, no longer uncollected", fin.ok && (await get(feeFail)).paymentStatus === "paid" && !(await get(feeFail)).cancellation?.feeUncollected);
    }

    section("13. Cancel less than 4h before → no refund");
    const late = await createBookingFor(ann, { ...draft, ...ukAhead(3) }, true);
    if (late.ok) refs.push(late.booking.ref);
    const cLate = late.ok ? await cancelOne(late.booking.ref, meAnn, { customerId: ann }) : null;
    const bLate = late.ok ? await get(late.booking.ref) : null;
    check("paid in full, nothing refunded", !!cLate?.ok && bLate?.paymentStatus === "paid" && (await stripeRefundsOf(bLate?.payment?.intentId)).length === 0 && (await refundRows(late.ok ? late.booking.ref : "")).length === 0);

    /* ---------- 14. Cleaner didn't turn up ---------- */
    section("14. Cleaner didn't turn up → admin full refund");
    const noShow = await make(ann, 20);
    await chargeBooking(noShow);
    await setData(noShow, { date: "2026-01-05", time: "10:00", status: "completed" });
    const cNoShow = await cancelOne(noShow, boss, { fullRefund: true, afterStart: true, reason: "Cleaner didn't turn up" });
    const bNoShow = await get(noShow);
    const sNoShow = await stripeRefundsOf(bNoShow.payment?.intentId);
    check("full £40 refunded through Stripe", cNoShow.ok && sNoShow.length === 1 && sNoShow[0].amount === 4000 && bNoShow.paymentStatus === "refunded");
    check("can't be refunded twice", !(await cancelOne(noShow, boss, { fullRefund: true, afterStart: true })).ok && (await stripeRefundsOf(bNoShow.payment?.intentId)).length === 1);

    /* ---------- 15. Discount codes ---------- */
    section("15. Discount code: the card is charged the discounted total");
    const coupon: Coupon = { id: `qa-cpn-${tag}`, code: `QA${tag.toUpperCase()}`, type: "percent", value: 15, description: "QA", minSpend: 0, active: true, uses: 0 };
    await db.from("coupons").insert({ id: coupon.id, data: coupon });
    couponIds.push(coupon.id);
    const disc = await createBookingFor(ann, { ...draft, ...ukAhead(5), couponCode: coupon.code }, true);
    if (disc.ok) refs.push(disc.booking.ref);
    const piDisc = disc.ok ? await intentsFor(ann, disc.booking.ref) : [];
    check("charged amount = booking total after the discount", disc.ok && disc.booking.pricing.couponDiscount > 0 && piDisc[0]?.amount === toPence(disc.booking.pricing.total), disc.ok ? `£${disc.booking.pricing.total} → ${piDisc[0]?.amount}p` : disc.error);

    /* ---------- 16. Double clicks ---------- */
    section("16. Two cancels at the same moment → one refund");
    const dbl = await make(ann, 20);
    await chargeBooking(dbl);
    const two = await Promise.all([cancelOne(dbl, meAnn, { customerId: ann }), cancelOne(dbl, boss, {}), cancelOne(dbl, meAnn, { customerId: ann })]);
    const bDbl = await get(dbl);
    check("exactly one cancellation succeeds", two.filter((x) => x.ok).length === 1, two.map((x) => (x.ok ? "ok" : x.code)).join(","));
    check("exactly one Stripe refund", (await stripeRefundsOf(bDbl.payment?.intentId)).length === 1 && (await refundRows(dbl)).length === 1);
    check("refunding again does nothing", (await stripeRefund(dbl)) === "skipped" && (await stripeRefundsOf(bDbl.payment?.intentId)).length === 1);

    /* ---------- Extra safety checks ---------- */
    section("Safety: payment in progress");
    const busy = await make(ann, 20, { paymentStatus: "processing", payment: { amountPence: 4000, provider: "stripe", attempt: 1, claimedAt: new Date().toISOString() } });
    const cBusy = await cancelOne(busy, meAnn, { customerId: ann });
    check("can't cancel while the card is being charged", !cBusy.ok && cBusy.code === "busy");
    const stale = await make(ann, 20, { paymentStatus: "processing", payment: { amountPence: 4000, provider: "stripe", attempt: 1, claimedAt: new Date(Date.now() - 20 * 60_000).toISOString() } });
    await chargeDue({ customerId: ann });
    check("an interrupted charge is finished by the next run (once)", (await get(stale)).paymentStatus === "paid" && (await intentsFor(ann, stale)).length === 1);
    await setData(busy, { payment: { amountPence: 4000, provider: "stripe", attempt: 1, claimedAt: new Date(Date.now() - 20 * 60_000).toISOString() } });
    const cBusy2 = await cancelOne(busy, meAnn, { customerId: ann });
    const bBusy = await get(busy);
    check("…and cancelling then finishes the charge first, then refunds 50%", cBusy2.ok && (await stripeRefundsOf(bBusy.payment?.intentId))[0]?.amount === 2000);

    section("Safety: refund that fails, then retried");
    const bad = await make(ann, 30, { paymentStatus: "paid", payment: { amountPence: 4000, provider: "stripe", intentId: "pi_qa_does_not_exist" } });
    await cancelOne(bad, meAnn, { customerId: ann });
    const rfBad = (await refundRows(bad))[0];
    check("Stripe refusal → refund Failed (never shown as refunded)", rfBad?.status === "failed" && (await get(bad)).paymentStatus === "paid", rfBad?.failure_reason);
    const real = await make(ann, 20);
    await chargeBooking(real);
    await setData(bad, { payment: (await get(real)).payment }); // e.g. the admin fixed the payment link
    await setRefundStatus(rfBad.id, "pending", boss);
    const retried = await stripeRefund(bad);
    check("retry refunds through Stripe", retried === "completed" && (await refundRows(bad))[0]?.status === "completed" && (await get(bad)).paymentStatus === "refunded");

    section("Safety: someone edits their own profile to point at another Stripe customer");
    const annCus = await stripeCustomerFor(ann);
    await db
      .from("customers")
      .update({ data: { ...((await db.from("customers").select("data").eq("id", dan).single()).data!.data as object), stripeCustomerId: annCus!.id } })
      .eq("id", dan);
    const danCus = await stripeCustomerFor(dan);
    check("Ann's Stripe customer is ignored for Dan", danCus?.id !== annCus!.id);
    check("Dan doesn't see or use Ann's card", (await savedCard(dan)) === null);
    const danRef = await make(dan, 20);
    await chargeDue({ customerId: dan });
    check("Dan's visit isn't charged to Ann's card", (await intentsFor(ann, danRef)).length === 0 && (await get(danRef)).paymentStatus === "failed");

    /* ---------- Webhook ---------- */
    section("Stripe webhook");
    check("fake (badly signed) call is rejected", (await send(evt("payment_intent.succeeded", {}), "whsec_wrong")).status === 400);
    check("call without a signature is rejected", (await POST(new Request("http://localhost/api/stripe/webhook", { method: "POST", body: "{}" }))).status === 400);
    // A charge whose result never got saved (server stopped mid-way): Stripe's message completes it
    const hook = await make(ann, 20);
    await chargeBooking(hook);
    const hookPi = (await stripe().paymentIntents.retrieve((await get(hook)).payment!.intentId!)) as Stripe.PaymentIntent;
    await setData(hook, { paymentStatus: "processing", payment: { amountPence: 4000, provider: "stripe", attempt: 1, claimedAt: new Date().toISOString() } });
    const r1 = await send(evt("payment_intent.succeeded", hookPi));
    check("payment_intent.succeeded marks the booking Paid", r1.status === 200 && (await get(hook)).paymentStatus === "paid" && (await get(hook)).payment?.intentId === hookPi.id);
    const dupId = `evt_qa_dup_${randomBytes(4).toString("hex")}`;
    const r2a = await send(evt("payment_intent.succeeded", hookPi, dupId));
    const r2b = await send(evt("payment_intent.succeeded", hookPi, dupId));
    const seen = (await db.from("stripe_events").select("id").eq("id", dupId)).data ?? [];
    check("the same event delivered twice is handled once", r2a.status === 200 && r2b.status === 200 && seen.length === 1 && (await get(hook)).paymentStatus === "paid" && (await ledgerOf(hook)).length === 1);
    // Refund that Stripe finishes later
    const pend = await make(ann, 30, { paymentStatus: "paid", payment: { amountPence: 4000, provider: "stripe", intentId: "pi_qa_pending" } });
    await cancelOne(pend, meAnn, { customerId: ann }); // fails at Stripe (fake intent) → failed
    const rfPend = (await refundRows(pend))[0];
    await setRefundStatus(rfPend.id, "pending", boss);
    const r3 = await send(evt("refund.updated", { id: "re_qa_1", object: "refund", status: "succeeded", amount: 4000, metadata: { refund_id: rfPend.id, booking_ref: pend } }));
    check("refund.updated (succeeded) completes the refund", r3.status === 200 && (await refundRows(pend))[0]?.status === "completed" && (await get(pend)).paymentStatus === "refunded");
  } finally {
    await db.from("payments").delete().in("customer_id", users);
    await db.from("bookings").delete().in("id", refs);
    if (eventIds.length) await db.from("stripe_events").delete().in("id", eventIds);
    if (seriesIds.length) await db.from("booking_series").delete().in("id", seriesIds);
    if (couponIds.length) await db.from("coupons").delete().in("id", couponIds);
    for (const id of stripeCustomers)
      await stripe()
        .customers.del(id)
        .catch(() => undefined);
    for (const id of users) {
      await db.from("customers").delete().eq("id", id);
      await db.from("profiles").delete().eq("id", id);
      await db.auth.admin.deleteUser(id);
    }
    const { data: notes } = await db.from("notifications").select("id, data");
    const qa = (notes ?? []).filter((x) => /QA Pay|GN-QP/.test(JSON.stringify(x.data))).map((x) => x.id);
    if (qa.length) await db.from("notifications").delete().in("id", qa);
  }
  console.log(failures ? `\n${failures} check(s) FAILED` : "\nAll payment checks passed.");
  process.exit(failures ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
