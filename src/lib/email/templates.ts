import "server-only";
import type { Booking, BookingSeries, Coupon, Pro } from "@/types";
import { planName } from "@/lib/series";
import { formatDate } from "@/lib/utils";
import { collectedPence } from "@/lib/policy";
import type { Email } from "./send";

/* ---------------- building blocks ---------------- */

const BRAND = "#f2602b";
const INK = "#2a2725";
const SOFT = "#6b625b";
const LINE = "#ece4da";
const CREAM = "#fdf8f2";

export type Brand = { phone: string; whatsapp: string; site: string };

export const esc = (s: unknown) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
const money = (pounds: number) => `£${pounds.toFixed(2)}`;
const pence = (p: number) => money(p / 100);
/** Paid for this booking (incl. extra hours), before any cancellation refund */
const paidPence = (b: Booking) => collectedPence(b) + (b.refundedParts ?? []).filter((p) => p.key.startsWith("refund-")).reduce((n, p) => n + p.amountPence, 0);
const longDate = (iso: string) => formatDate(iso, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const first = (name: string) => (name || "there").trim().split(/\s+/)[0];
const endTime = (b: Pick<Booking, "time" | "options">) => {
  const [h, m] = b.time.split(":").map(Number);
  const mins = h * 60 + m + Math.round(b.options.hours * 60);
  return `${String(Math.floor(mins / 60) % 24).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`;
};
const bookingUrl = (site: string, ref: string) => `${site}/account?tab=bookings&booking=${encodeURIComponent(ref)}`;

function layout(brand: Brand, title: string, body: string, preheader = "") {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title></head>
<body style="margin:0;padding:0;background:${CREAM};font-family:Arial,Helvetica,sans-serif;color:${INK};">
<span style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(preheader)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${CREAM};padding:24px 12px;"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:20px;overflow:hidden;border:1px solid ${LINE};">
<tr><td style="background:${BRAND};padding:22px 28px;"><span style="font-size:22px;font-weight:800;color:#ffffff;letter-spacing:-0.3px;">Ginnara Services</span><br><span style="font-size:12px;color:#ffe8dc;">Home cleaning in London</span></td></tr>
<tr><td style="padding:28px;font-size:15px;line-height:1.6;">${body}</td></tr>
<tr><td style="padding:20px 28px;background:${CREAM};font-size:12px;line-height:1.6;color:${SOFT};border-top:1px solid ${LINE};">
Questions? Just reply to this email${brand.whatsapp ? `, or WhatsApp us on <a href="https://wa.me/${brand.whatsapp.replace(/\D/g, "")}" style="color:${BRAND};">${esc(brand.whatsapp)}</a>` : ""}.<br>
Ginnara Services · London · <a href="${esc(brand.site)}" style="color:${SOFT};">${esc(brand.site.replace(/^https?:\/\//, ""))}</a>
</td></tr></table></td></tr></table></body></html>`;
}

const h1 = (t: string) => `<h1 style="margin:0 0 12px;font-size:22px;line-height:1.3;color:${INK};">${t}</h1>`;
const p = (t: string) => `<p style="margin:0 0 14px;">${t}</p>`;
const button = (href: string, label: string) => `<p style="margin:22px 0;"><a href="${esc(href)}" style="display:inline-block;background:${BRAND};color:#ffffff;text-decoration:none;font-weight:700;padding:12px 22px;border-radius:999px;">${esc(label)}</a></p>`;
const note = (t: string, tone: "info" | "warn" | "ok" = "info") => `<p style="margin:16px 0;padding:12px 14px;border-radius:12px;background:${tone === "warn" ? "#fff4d6" : tone === "ok" ? "#e6f6ee" : "#fdeee7"};font-size:14px;">${t}</p>`;
const table = (rows: [string, string][]) =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid ${LINE};border-radius:14px;margin:8px 0 16px;">${rows
    .map(([k, v], i) => `<tr><td style="padding:9px 14px;font-size:14px;color:${SOFT};${i ? `border-top:1px solid ${LINE};` : ""}">${esc(k)}</td><td style="padding:9px 14px;font-size:14px;font-weight:700;text-align:right;${i ? `border-top:1px solid ${LINE};` : ""}">${v}</td></tr>`)
    .join("")}</table>`;
const textOf = (lines: (string | false | undefined)[]) => lines.filter(Boolean).join("\n");

function bookingRows(b: Booking): [string, string][] {
  const rows: [string, string][] = [
    ["Service", esc(b.serviceName)],
    ["Date", esc(longDate(b.date))],
    ["Time", `${esc(b.time)} – ${esc(endTime(b))} (${b.options.hours}h)`],
    ["Address", esc([b.address.street, b.address.unit, b.address.postcode].filter(Boolean).join(", "))],
    ["Price", esc(money(b.pricing.total))],
    ["Reference", esc(b.ref)],
  ];
  if (b.series && b.series.frequency !== "once") rows.splice(1, 0, ["Plan", `${esc(planName(b.series!))} · cleaning ${b.series.index + 1}`]);
  return rows;
}
const bookingText = (b: Booking) => textOf([`Service: ${b.serviceName}`, `Date: ${longDate(b.date)}`, `Time: ${b.time}–${endTime(b)} (${b.options.hours}h)`, `Address: ${[b.address.street, b.address.postcode].filter(Boolean).join(", ")}`, `Price: ${money(b.pricing.total)}`, `Reference: ${b.ref}`]);

const POLICY_HTML = `<p style="margin:0 0 8px;font-size:13px;color:${SOFT};"><strong>Cancellation policy:</strong> more than 24 hours before — free; from 24 hours down to 4 hours before — 50% refund; less than 4 hours before — no refund. Free rescheduling up to 24 hours before.</p>`;
const EQUIPMENT = "Please have a working <strong>vacuum cleaner and mop</strong> ready — our cleaners don't bring equipment.";

/* ---------------- customer emails ---------------- */

export function bookingReceived(b: Booking, brand: Brand, visits = 1): Email {
  const repeat = b.series && b.series.frequency !== "once";
  const day = formatDate(b.date, { weekday: "long" });
  const pay = paidNow(b, !!repeat);
  const when = b.series?.days?.length ? b.series.days.map((d) => d.replace(" ", " at ")).join(", ") : `${b.series?.frequency === "fortnightly" ? "other " : ""}${day} at ${b.time}`;
  const plan = repeat ? `Your ${planName(b.series!).toLowerCase()} cleaning is set up: every ${when}. We've booked your first ${visits} cleanings and add more automatically. You can move or cancel any single cleaning — or the whole plan — from your account.` : "";
  return {
    key: `booking_received:${b.ref}`,
    kind: "booking_received",
    to: b.customer.email,
    bookingRef: b.ref,
    subject: `Booking received — ${b.serviceName}, ${formatDate(b.date, { weekday: "short", day: "numeric", month: "short" })}`,
    html: layout(
      brand,
      "Booking received",
      h1(`Thanks, ${esc(first(b.customer.name))}! We've got your booking.`) +
        p("Our team is now matching you with a vetted cleaner. We'll confirm your cleaner within 12 hours and email you as soon as they're assigned.") +
        table(bookingRows(b)) +
        (repeat ? note(esc(plan)) : "") +
        note(EQUIPMENT, "warn") +
        (b.cardMissing ? note(`Please add a payment card in your account (Personal info → Payment card) before your cleaning. It's charged automatically 24 hours before ${repeat ? "each" : "your"} cleaning — nothing is taken now.`, "warn") + button(`${brand.site}/account?tab=profile`, "Add my card") : (pay ? p(esc(pay)) : "") + button(bookingUrl(brand.site, b.ref), "View my booking")) +
        POLICY_HTML,
      "We'll confirm your cleaner within 12 hours.",
    ),
    text: textOf([`Thanks, ${first(b.customer.name)}! We've got your booking.`, "We'll confirm your cleaner within 12 hours.", "", bookingText(b), repeat && `\n${plan}`, "", !b.cardMissing && pay, "Please have a working vacuum cleaner and mop ready.", `View your booking: ${bookingUrl(brand.site, b.ref)}`]),
  };
}

/** What the customer has paid, or will pay, for a new booking */
function paidNow(b: Booking, repeat: boolean) {
  const card = b.card ? ` (${b.card})` : "";
  const later = repeat ? " Each later cleaning of your plan is charged automatically to the same card 24 hours before it starts." : "";
  if (b.paymentStatus === "paid") return `We've taken £${(b.payment?.amountPence ? b.payment.amountPence / 100 : b.pricing.total).toFixed(2)} from your card${card} for ${repeat ? "your first" : "this"} cleaning.${later}`;
  if (b.billing === "stripe") return `Your card${card} is charged automatically 24 hours before ${repeat ? "each" : "your"} cleaning — nothing is taken now.`;
  return undefined;
}

export function cleanerConfirmed(b: Booking, pro: Pick<Pro, "id" | "name"> | null, brand: Brand, laterVisits = 0): Email {
  const name = pro?.name ? first(pro.name) : "your cleaner";
  return {
    key: `cleaner_confirmed:${b.ref}:${pro?.id ?? ""}:${b.date}:${b.time}`,
    kind: "cleaner_confirmed",
    to: b.customer.email,
    bookingRef: b.ref,
    subject: `Your cleaner is confirmed — ${formatDate(b.date, { weekday: "short", day: "numeric", month: "short" })} at ${b.time}`,
    html: layout(
      brand,
      "Cleaner confirmed",
      h1(`Good news — ${esc(name)} will be cleaning for you`) +
        p(`Your booking is confirmed. ${esc(name)} is a vetted Ginnara cleaner and will arrive at ${esc(b.time)}.`) +
        table([["Cleaner", esc(pro?.name ?? "Confirmed")], ...bookingRows(b)]) +
        (laterVisits ? note(`${esc(name)} is also your regular cleaner for the next ${laterVisits} cleaning(s) in your plan.`, "ok") : "") +
        note(EQUIPMENT, "warn") +
        button(bookingUrl(brand.site, b.ref), "View my booking") +
        POLICY_HTML,
      `${name} is confirmed for your cleaning.`,
    ),
    text: textOf([`Your cleaner is confirmed: ${pro?.name ?? ""}`, "", bookingText(b), "", "Please have a working vacuum cleaner and mop ready.", `View your booking: ${bookingUrl(brand.site, b.ref)}`]),
  };
}

export function rescheduled(b: Booking, from: { date: string; time: string }, outcome: "retained" | "removed" | "none", brand: Brand, moved = 1): Email {
  const cleaner = outcome === "retained" ? "Your cleaner is free at the new time and stays the same." : outcome === "removed" ? "Your previous cleaner isn't free at the new time, so we're assigning another vetted cleaner — we'll email you when they're confirmed." : "We'll confirm your cleaner for the new time and email you when they're assigned.";
  return {
    key: `rescheduled:${b.ref}:${b.rescheduledAt ?? `${b.date}${b.time}`}`,
    kind: "rescheduled",
    to: b.customer.email,
    bookingRef: b.ref,
    subject: `Booking rescheduled — now ${formatDate(b.date, { weekday: "short", day: "numeric", month: "short" })} at ${b.time}`,
    html: layout(
      brand,
      "Booking rescheduled",
      h1("Your booking has been moved") +
        table([
          ["Was", `<span style="text-decoration:line-through;color:${SOFT};font-weight:400;">${esc(longDate(from.date))} at ${esc(from.time)}</span>`],
          ["Now", `${esc(longDate(b.date))} at ${esc(b.time)}`],
        ]) +
        (moved > 1 ? note(`This and your ${moved - 1} later cleaning(s) have moved — your regular cleaning now continues every ${b.series?.frequency === "fortnightly" ? "other " : ""}${esc(formatDate(b.date, { weekday: "long" }))} at ${esc(b.time)}.`) : "") +
        p(esc(cleaner)) +
        table(bookingRows(b)) +
        button(bookingUrl(brand.site, b.ref), "View my booking") +
        POLICY_HTML,
      `Now ${formatDate(b.date)} at ${b.time}.`,
    ),
    text: textOf([`Your booking has been moved from ${longDate(from.date)} ${from.time} to ${longDate(b.date)} ${b.time}.`, moved > 1 && `${moved - 1} later cleaning(s) moved too.`, cleaner, "", bookingText(b)]),
  };
}

/** The booking's length (and so its price) was changed */
export function hoursChanged(b: Booking, fromHours: number, fromTotal: number, outcome: "retained" | "removed" | "none", brand: Brand, visits = 1, paid?: { extraPence: number; refundPence: number }): Email {
  const cleaner = outcome === "retained" ? "Your cleaner is free for the longer time and stays the same." : outcome === "removed" ? "Your previous cleaner isn't free for the new length, so we're assigning another vetted cleaner — we'll email you when they're confirmed." : "";
  const money2 = (n: number) => money(n);
  const pay = paid?.extraPence ? `We've charged ${pence(paid.extraPence)} for the extra time to your card. You only pay the difference — your earlier payment still counts.` : paid?.refundPence ? `We've refunded ${pence(paid.refundPence)} to your card for the shorter time. Refunds usually show on your statement within 5–10 working days.` : b.billing === "stripe" && b.paymentStatus !== "paid" ? "Nothing has been charged yet: the new price is taken from your card 24 hours before the cleaning." : "";
  return {
    key: `hours:${b.ref}:${b.hoursChangedAt ?? b.options.hours}`,
    kind: "hours_changed",
    to: b.customer.email,
    bookingRef: b.ref,
    subject: `Booking updated — now ${b.options.hours} hours`,
    html: layout(
      brand,
      "Booking updated",
      h1("Your booking length has changed") +
        table([
          ["Was", `<span style="text-decoration:line-through;color:${SOFT};font-weight:400;">${esc(String(fromHours))} hours · ${esc(money2(fromTotal))}</span>`],
          ["Now", `${esc(String(b.options.hours))} hours · ${esc(money2(b.pricing.total))}`],
        ]) +
        (visits > 1 ? note(`This and your ${visits - 1} later cleaning(s) are now ${b.options.hours} hours each.`) : "") +
        (pay ? p(esc(pay)) : "") +
        (cleaner ? p(esc(cleaner)) : "") +
        table(bookingRows(b)) +
        button(bookingUrl(brand.site, b.ref), "View my booking") +
        POLICY_HTML,
      `Now ${b.options.hours} hours, ${money2(b.pricing.total)}.`,
    ),
    text: textOf([`Your booking ${b.ref} is now ${b.options.hours} hours (was ${fromHours}). New price: ${money2(b.pricing.total)} (was ${money2(fromTotal)}).`, visits > 1 && `${visits - 1} later cleaning(s) changed too.`, pay, cleaner, "", bookingText(b)]),
  };
}

/** The 3 subjects from the policy brief, plus "No Charge" for early, uncharged cancellations */
export function cancellationSubject(b: Booking) {
  const r = b.refund;
  if (r && r.amountPence > 0) return r.pct >= 100 ? "Booking Cancelled — Full Refund Initiated" : "Booking Cancelled — Partial Refund Initiated";
  if (r && r.feePence > 0) return "Booking Cancelled — Cancellation Fee Applied";
  return "Booking Cancelled — No Charge";
}

export function cancelled(b: Booking, brand: Brand, planContinues?: { next?: Booking }): Email {
  const r = b.refund;
  const c = b.cancellation;
  const paid = b.payment?.amountPence && b.paymentStatus !== "voided" ? pence(paidPence(b)) : "Not charged";
  const rows: [string, string][] = [
    ["Service", esc(b.serviceName)],
    ["Was scheduled", `${esc(longDate(b.date))} at ${esc(b.time)}`],
    ["Reference", esc(b.ref)],
    ["Booking amount", esc(money(b.pricing.total))],
    ["Payment", esc(paid)],
    ["Refund", `${r?.pct ?? 0}% · ${pence(r?.amountPence ?? 0)}`],
    ["Cancellation fee", esc(pence(r?.feePence ?? 0))],
    ["Cancelled on", esc(c ? new Date(c.at).toLocaleString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "")],
  ];
  const money_ =
    r && r.amountPence > 0
      ? note(`We've started your refund of <strong>${pence(r.amountPence)}</strong>${r.feePence ? ` (a ${pence(r.feePence)} cancellation fee applies)` : ""}. Refunds usually reach your card within 5–10 working days — we'll email you when it's completed.`, "ok")
      : r && r.feePence > 0
        ? note(
            c?.feeUncollected
              ? `A cancellation fee of <strong>${pence(r.feePence)}</strong> applies under our policy. Your last payment didn't go through, so our team will be in touch.`
              : `Because the booking was cancelled ${c && c.hoursBefore <= 0 ? "after its start time" : `${c && c.hoursBefore < 4 ? "less than 4 hours" : "less than 24 hours"} before the start`}, a cancellation fee of <strong>${pence(r.feePence)}</strong> applies under our cancellation policy${r.amountPence === 0 && c && c.hoursBefore < 4 ? " and no refund is due" : ""}.`,
            "warn",
          )
        : note("You haven't been charged anything for this booking.", "ok");
  return {
    key: `cancelled:${b.ref}`,
    kind: "cancelled",
    to: b.customer.email,
    bookingRef: b.ref,
    subject: cancellationSubject(b),
    html: layout(
      brand,
      "Booking cancelled",
      h1("Your booking is cancelled") +
        (c?.by === "admin" ? p(`This booking was cancelled by our team${c.reason ? `: “${esc(c.reason)}”` : "."} We're sorry for any inconvenience.`) : p(`We've cancelled your ${esc(b.serviceName.toLowerCase())} as requested.`)) +
        table(rows) +
        money_ +
        (planContinues ? note(`Only this cleaning was cancelled — your regular plan continues${planContinues.next ? `. Next cleaning: ${esc(longDate(planContinues.next.date))} at ${esc(planContinues.next.time)}` : ""}.`) : "") +
        POLICY_HTML +
        button(`${brand.site}/booking`, "Book another clean"),
      cancellationSubject(b),
    ),
    text: textOf([cancellationSubject(b), "", `Service: ${b.serviceName}`, `Was scheduled: ${longDate(b.date)} at ${b.time}`, `Reference: ${b.ref}`, `Payment: ${paid}`, `Refund: ${r?.pct ?? 0}% · ${pence(r?.amountPence ?? 0)}`, `Cancellation fee: ${pence(r?.feePence ?? 0)}`, planContinues && "Your regular plan continues."]),
  };
}

export function planCancelled(series: BookingSeries, visits: Booking[], brand: Brand, byAdmin?: { reason?: string }): Email {
  const freq = planName(series).toLowerCase();
  const to = visits[0]?.customer.email ?? series.template.customer.email;
  const name = visits[0]?.customer.name ?? series.template.customer.name;
  const refund = visits.reduce((t, b) => t + (b.refund?.amountPence ?? 0), 0);
  const fees = visits.reduce((t, b) => t + (b.refund?.feePence ?? 0), 0);
  const rows = visits
    .slice()
    .sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`))
    .map(
      (b) =>
        `<tr><td style="padding:8px 10px;border-top:1px solid ${LINE};font-size:13px;">${esc(formatDate(b.date, { weekday: "short", day: "numeric", month: "short" }))} ${esc(b.time)}</td><td style="padding:8px 10px;border-top:1px solid ${LINE};font-size:13px;">${b.payment?.amountPence && b.paymentStatus !== "voided" ? `Paid ${pence(paidPence(b))}` : "Not charged"}</td><td style="padding:8px 10px;border-top:1px solid ${LINE};font-size:13px;text-align:right;">${pence(b.refund?.amountPence ?? 0)}</td><td style="padding:8px 10px;border-top:1px solid ${LINE};font-size:13px;text-align:right;">${pence(b.refund?.feePence ?? 0)}</td></tr>`,
    )
    .join("");
  return {
    key: `plan_cancelled:${series.id}`,
    kind: "plan_cancelled",
    to,
    subject: `Your ${freq} cleaning plan is cancelled`,
    html: layout(
      brand,
      "Plan cancelled",
      h1(`Your ${esc(freq)} cleaning plan is cancelled`) +
        p(byAdmin ? `Our team has cancelled your ${esc(freq)} plan${byAdmin.reason ? `: “${esc(byAdmin.reason)}”` : "."}` : `Hi ${esc(first(name))}, as requested we've stopped your ${esc(freq)} cleaning. No new cleanings will be booked. Your past cleanings and history stay in your account.`) +
        (visits.length
          ? `<p style="margin:0 0 6px;font-weight:700;">${visits.length} upcoming cleaning(s) cancelled</p><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid ${LINE};border-radius:14px;margin:0 0 16px;"><tr><th align="left" style="padding:8px 10px;font-size:12px;color:${SOFT};">Date</th><th align="left" style="padding:8px 10px;font-size:12px;color:${SOFT};">Payment</th><th align="right" style="padding:8px 10px;font-size:12px;color:${SOFT};">Refund</th><th align="right" style="padding:8px 10px;font-size:12px;color:${SOFT};">Fee</th></tr>${rows}</table>`
          : p("You had no upcoming cleanings, so only the plan was stopped.")) +
        table([
          ["Total refunds", pence(refund)],
          ["Cancellation fees", pence(fees)],
        ]) +
        (refund ? note("Refunds usually reach your card within 5–10 working days — we'll email you when each one is completed.", "ok") : note("Cleanings that hadn't been charged yet are simply cancelled — you won't be charged for them.", "ok")) +
        POLICY_HTML +
        button(`${brand.site}/booking`, "Book a one-off clean"),
      `${visits.length} cleaning(s) cancelled.`,
    ),
    text: textOf([`Your ${freq} cleaning plan is cancelled.`, `${visits.length} upcoming cleaning(s) cancelled.`, `Total refunds: ${pence(refund)} · Fees: ${pence(fees)}`, ...visits.map((b) => `- ${b.date} ${b.time}: refund ${pence(b.refund?.amountPence ?? 0)}, fee ${pence(b.refund?.feePence ?? 0)}`)]),
  };
}

export function refundCompleted(b: Booking, refundId: string, amountPence: number, reference: string | undefined, brand: Brand): Email {
  return {
    key: `refund_completed:${refundId}`,
    kind: "refund_completed",
    to: b.customer.email,
    bookingRef: b.ref,
    subject: `Your refund of ${pence(amountPence)} is on its way`,
    html: layout(
      brand,
      "Refund completed",
      h1(`Refund of ${pence(amountPence)} sent`) +
        p(`We've refunded <strong>${pence(amountPence)}</strong> for your cancelled ${esc(b.serviceName.toLowerCase())} on ${esc(longDate(b.date))}. Depending on your bank it can take a few working days to show on your statement.`) +
        table([["Booking", esc(b.ref)], ["Refund", esc(pence(amountPence))], ...(reference ? ([["Reference", esc(reference)]] as [string, string][]) : [])]),
      `Refund of ${pence(amountPence)} sent.`,
    ),
    text: textOf([`Refund of ${pence(amountPence)} sent for booking ${b.ref}.`, reference && `Reference: ${reference}`]),
  };
}

/** Deadline to pay before the visit is cancelled, e.g. "Tuesday 9 December at 06:00" (UK time) */
function payDeadline(b: Booking) {
  const [h, m] = b.time.split(":").map(Number);
  let mins = h * 60 + m - 4 * 60;
  let date = b.date;
  if (mins < 0) {
    mins += 1440;
    const d = new Date(`${b.date}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 1);
    date = d.toISOString().slice(0, 10);
  }
  return `${longDate(date)} at ${String(Math.floor(mins / 60)).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`;
}

export function paymentFailed(b: Booking, reason: string, brand: Brand): Email {
  const fee = b.status === "cancelled";
  const amount = fee ? (b.refund?.feePence ?? 0) : Math.round(b.pricing.total * 100);
  const confirm = b.paymentStatus === "requires_action" || !!b.payment?.needsAction;
  const link = bookingUrl(brand.site, b.ref);
  return {
    key: `payment_failed:${b.ref}:${b.payment?.attempt ?? 0}:${fee ? "fee" : confirm ? "action" : "visit"}`,
    kind: "payment_failed",
    to: b.customer.email,
    bookingRef: b.ref,
    subject: fee ? "Action Required – Your Ginnara cancellation fee payment failed" : confirm ? "Action Required – Please confirm your Ginnara Cleaning payment" : "Action Required – Your Ginnara Cleaning Payment Failed",
    html: layout(
      brand,
      "Payment needed",
      h1(confirm ? "Please confirm your payment" : "Your payment failed") +
        p(`Hello ${esc(first(b.customer.name))},`) +
        p(fee ? `We were unable to take the cancellation fee for your cancelled cleaning.` : confirm ? `Your bank has asked you to confirm the payment for your upcoming cleaning appointment.` : `We were unable to process the payment for your upcoming cleaning appointment.`) +
        table([["Date", esc(longDate(b.date))], ["Time", esc(b.time)], ["Amount", esc(pence(amount))], ...(confirm ? [] : ([["Reason", esc(reason)]] as [string, string][]))]) +
        p(`Please ${confirm ? "confirm the payment" : "update your payment method or complete your payment"} using the secure link below. You'll be asked to sign in to your Ginnara account.`) +
        button(link, confirm ? "Confirm payment" : "Update payment / Pay now") +
        (fee ? "" : note(`Please complete the payment at least 4 hours before your scheduled cleaning — by <strong>${esc(payDeadline(b))}</strong>. If payment is not received by then, this particular appointment will be automatically cancelled. Your other appointments are not affected.`, "warn")) +
        p("Thank you,<br>Ginnara Cleaning Team"),
      confirm ? "Your bank asked you to confirm a payment." : "Your card payment didn't go through.",
    ),
    text: textOf([
      `Hello ${first(b.customer.name)},`,
      confirm ? "Your bank has asked you to confirm the payment for your upcoming cleaning." : "We were unable to process the payment for your upcoming cleaning appointment.",
      `Date: ${longDate(b.date)}`,
      `Time: ${b.time}`,
      `Amount: ${pence(amount)}`,
      !confirm && `Reason: ${reason}`,
      `Pay now (sign in required): ${link}`,
      !fee && `Please pay by ${payDeadline(b)} (4 hours before your cleaning). If payment is not received by then, this appointment will be automatically cancelled.`,
      "Thank you, Ginnara Cleaning Team",
    ]),
  };
}

export function unpaidCancelled(b: Booking, brand: Brand): Email {
  return {
    key: `payment_cancelled:${b.ref}`,
    kind: "payment_cancelled",
    to: b.customer.email,
    bookingRef: b.ref,
    subject: "Your Ginnara Cleaning Appointment Has Been Cancelled",
    html: layout(
      brand,
      "Appointment cancelled",
      h1("Your appointment has been cancelled") +
        p(`Hello ${esc(first(b.customer.name))},`) +
        p("Unfortunately, we could not receive payment for your upcoming cleaning appointment before the payment deadline. Your appointment has therefore been cancelled. You have not been charged for it.") +
        table([
          ["Date", esc(longDate(b.date))],
          ["Time", esc(b.time)],
          ["Booking", esc(b.ref)],
        ]) +
        (b.series ? p("Your other recurring appointments remain unchanged.") : "") +
        p("If you would like to book this appointment again, please visit your Ginnara account.") +
        button(`${brand.site}/account?tab=bookings`, "Go to my account") +
        p("Thank you,<br>Ginnara Cleaning Team"),
      "Payment wasn't received before the deadline.",
    ),
    text: textOf([
      `Hello ${first(b.customer.name)},`,
      "Unfortunately, we could not receive payment for your upcoming cleaning appointment before the payment deadline. Your appointment has therefore been cancelled.",
      `Date: ${longDate(b.date)}`,
      `Time: ${b.time}`,
      b.series && "Your other recurring appointments remain unchanged.",
      `If you would like to book this appointment again, please visit your Ginnara account: ${brand.site}/account`,
      "Thank you, Ginnara Cleaning Team",
    ]),
  };
}

export function reminder(b: Booking, pro: Pick<Pro, "name"> | null, brand: Brand): Email {
  return {
    key: `reminder:${b.ref}:${b.date}:${b.time}`,
    kind: "reminder",
    to: b.customer.email,
    bookingRef: b.ref,
    subject: `Reminder: your cleaning tomorrow at ${b.time}`,
    html: layout(
      brand,
      "Cleaning tomorrow",
      h1(`See you tomorrow, ${esc(first(b.customer.name))}!`) +
        p(`Just a reminder that ${pro?.name ? `<strong>${esc(first(pro.name))}</strong> is` : "your cleaner is"} coming tomorrow at <strong>${esc(b.time)}</strong>.`) +
        table(bookingRows(b)) +
        note(EQUIPMENT, "warn") +
        (b.accessNotes ? p(`<strong>Access notes you gave us:</strong> ${esc(b.accessNotes)}`) : "") +
        p("Need to change something? Rescheduling is no longer available online within 24 hours, but you can still cancel from your account (cancellation fees may apply) or reply to this email.") +
        button(bookingUrl(brand.site, b.ref), "View my booking"),
      `Your cleaning is tomorrow at ${b.time}.`,
    ),
    text: textOf([`Reminder: your cleaning is tomorrow at ${b.time}.`, "", bookingText(b), "", "Please have a working vacuum cleaner and mop ready."]),
  };
}

export function passwordReset(email: string, name: string | undefined, link: string, brand: Brand): Email {
  return {
    key: `password_reset:${email}:${Date.now()}`,
    kind: "password_reset",
    to: email,
    subject: "Reset your Ginnara password",
    html: layout(
      brand,
      "Reset your password",
      h1("Reset your password") +
        p(`Hi ${esc(first(name ?? ""))}, we received a request to reset the password for your Ginnara account. Click below to choose a new one. This link works once and expires in 1 hour.`) +
        button(link, "Choose a new password") +
        p(`<span style="font-size:13px;color:${SOFT};">If the button doesn't work, copy this link into your browser:<br><a href="${esc(link)}" style="color:${BRAND};word-break:break-all;">${esc(link)}</a></span>`) +
        note("Didn't ask for this? You can ignore this email — your password won't change."),
      "Choose a new password for your Ginnara account.",
    ),
    text: textOf(["Reset your Ginnara password", `Open this link to choose a new password (works once, expires in 1 hour): ${link}`, "", "Didn't ask for this? Ignore this email."]),
  };
}

/** The code stays out of the subject line, because subjects are kept in the admin email log */
export function confirmEmail(email: string, code: string, brand: Brand): Email {
  return {
    key: `confirm_email:${email}:${Date.now()}`,
    kind: "confirm_email",
    to: email,
    subject: "Your Ginnara confirmation code",
    html: layout(
      brand,
      "Confirm your email",
      h1("Confirm your email") + p("Enter this code on the website to finish creating your account. It works once and expires in 1 hour.") + `<p style="margin:20px 0;font-size:34px;font-weight:800;letter-spacing:8px;color:${BRAND};">${esc(code)}</p>` + note("Didn't try to sign up? You can ignore this email, and no account will be created."),
      "Enter this code to finish creating your account.",
    ),
    text: textOf(["Confirm your email", `Your code: ${code}`, "It works once and expires in 1 hour.", "", "Didn't try to sign up? Ignore this email."]),
  };
}

/** Sent when the admin adds a customer or partner */
export function accountInvite(email: string, name: string, link: string, kind: "customer" | "pro", brand: Brand): Email {
  return {
    key: `account_invite:${email}:${Date.now()}`,
    kind: "account_invite",
    to: email,
    subject: "Set up your Ginnara account",
    html: layout(
      brand,
      "Set up your account",
      h1(`Welcome to Ginnara, ${esc(first(name))}`) +
        p(`We've created ${kind === "pro" ? "a cleaner" : "an"} account for you. Choose a password to start using it.`) +
        button(link, "Choose my password") +
        p(`<span style="font-size:13px;color:${SOFT};">The link works once and expires in 1 hour. If it has expired, get a new one at <a href="${esc(brand.site)}/forgot-password" style="color:${BRAND};">${esc(brand.site.replace(/^https?:\/\//, ""))}/forgot-password</a>.</span>`),
      "Choose a password to start using your account.",
    ),
    text: textOf(["Set up your Ginnara account", `Choose a password: ${link}`, "", `The link expires in 1 hour. Get a new one at ${brand.site}/forgot-password`]),
  };
}

/* ---------------- offers (marketing) ---------------- */

/** A discount code, sent only to customers who ticked "Offers and news". Always carries an unsubscribe link. */
export function offerEmail(c: { id: string; name: string; email: string }, coupon: Coupon, brand: Brand, unsubscribe: string, oneClick: string): Email {
  const off = coupon.type === "percent" ? `${coupon.value}% off` : `${money(coupon.value)} off`;
  const min = coupon.minSpend > 0 ? `Valid on bookings of ${money(coupon.minSpend)} or more.` : "";
  const book = `${brand.site}/booking`;
  const html = layout(
    brand,
    `${off} your next clean`,
    `${h1(`${esc(off)} your next clean`)}
${p(`Hi ${esc(first(c.name))},`)}
${p(esc(coupon.description))}
<p style="margin:18px 0;text-align:center;"><span style="display:inline-block;padding:12px 22px;border:2px dashed ${BRAND};border-radius:14px;font-size:24px;font-weight:800;letter-spacing:2px;color:${INK};">${esc(coupon.code)}</span></p>
${p(`Enter the code on the last step of your booking.${min ? ` ${esc(min)}` : ""}`)}
${button(book, "Book a clean")}
<p style="margin:18px 0 0;font-size:12px;color:${SOFT};">You're getting this because you chose to hear about Ginnara offers. <a href="${esc(unsubscribe)}" style="color:${SOFT};">Unsubscribe</a></p>`,
    `Use ${coupon.code} for ${off}`,
  );
  const text = textOf([`Hi ${first(c.name)},`, "", coupon.description, "", `Your code: ${coupon.code} (${off})`, "Enter it on the last step of your booking.", min, "", `Book: ${book}`, "", `Unsubscribe: ${unsubscribe}`]);
  return { key: `offer:${coupon.id}:${c.id}`, kind: "offer", to: c.email, subject: `${off} your next clean with Ginnara`, html, text, headers: { "List-Unsubscribe": `<${oneClick}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } };
}

/* ---------------- admin emails ---------------- */

function adminEmail(key: string, kind: Email["kind"], subject: string, lines: [string, string][], brand: Brand, intro: string, link: string): Email {
  return {
    key,
    kind,
    to: "",
    subject: `[Ginnara admin] ${subject}`,
    html: layout(brand, subject, h1(esc(subject)) + p(esc(intro)) + table(lines.map(([k, v]) => [k, esc(v)])) + button(link, "Open admin panel"), intro),
    text: textOf([subject, intro, ...lines.map(([k, v]) => `${k}: ${v}`), link]),
  };
}

export function adminNewBooking(b: Booking, brand: Brand, visits = 1): Email {
  return adminEmail(
    `admin_new_booking:${b.ref}`,
    "admin_new_booking",
    `New booking ${b.ref} — assign a cleaner`,
    [
      ["Customer", `${b.customer.name} · ${b.customer.phone} · ${b.customer.email}`],
      ["Service", `${b.serviceName}${b.series && b.series.frequency !== "once" ? ` (${planName(b.series!)}, ${visits} visits created)` : ""}`],
      ["When", `${longDate(b.date)} at ${b.time} (${b.options.hours}h)`],
      ["Also available", (b.altTimes ?? []).join(", ") || "—"],
      ["Address", [b.address.street, b.address.unit, b.address.postcode].filter(Boolean).join(", ")],
      ["Price", money(b.pricing.total)],
    ],
    brand,
    "A new booking is waiting for a cleaner. Please confirm one within 12 hours.",
    `${brand.site}/admin#bookings`,
  );
}

export function adminNeedsPartner(b: Booking, why: string, brand: Brand): Email {
  return adminEmail(
    `admin_needs_partner:${b.ref}:${b.rescheduledAt ?? b.date}`,
    "admin_needs_partner",
    `${b.ref} needs a cleaner (rescheduled)`,
    [
      ["Customer", `${b.customer.name} · ${b.customer.phone}`],
      ["New time", `${longDate(b.date)} at ${b.time}`],
      ["Was", b.rescheduledFrom ? `${b.rescheduledFrom.date} ${b.rescheduledFrom.time}` : "—"],
      ["Why", why],
    ],
    brand,
    "The customer moved this booking and the previous cleaner isn't free. Please assign a new cleaner.",
    `${brand.site}/admin#bookings`,
  );
}

export function adminProApplication(pro: Pick<Pro, "id" | "name" | "email" | "phone" | "postcode" | "experience">, brand: Brand): Email {
  return adminEmail(
    `admin_pro_application:${pro.id}`,
    "admin_pro_application",
    `New cleaner application — ${pro.name}`,
    [
      ["Name", pro.name],
      ["Email", pro.email],
      ["Phone", pro.phone],
      ["Postcode", pro.postcode],
      ["Experience", pro.experience],
    ],
    brand,
    "A cleaner has applied to join Ginnara. Review and approve or reject the application.",
    `${brand.site}/admin#pros`,
  );
}

export function adminContact(c: { id: string; name: string; email: string; phone?: string; topic: string; message: string; bookingRef?: string }, brand: Brand): Email {
  return adminEmail(`admin_contact:${c.id}`, "admin_contact", `New message: ${c.topic}`, [["From", `${c.name} · ${c.email}${c.phone ? ` · ${c.phone}` : ""}`], ["Topic", c.topic], ...(c.bookingRef ? ([["Booking", c.bookingRef]] as [string, string][]) : []), ["Message", c.message]], brand, "A new message arrived through the contact form.", `${brand.site}/admin#enquiries`);
}

export function adminAttention(key: string, title: string, details: [string, string][], brand: Brand, section = "cancellations"): Email {
  return adminEmail(`admin_attention:${key}`, "admin_attention", title, details, brand, "Something needs your attention.", `${brand.site}/admin#${section}`);
}

/* ---------------------------------------------------------------- cleaner applications */

type AppMail = { id: string; email: string; name: string };
const appUrl = (brand: Brand) => `${brand.site}/pro/register`;

/** Sign-in code for cleaner applicants (no password: a new code each time) */
export function applicantCode(email: string, code: string, brand: Brand): Email {
  return {
    key: `applicant_code:${email}:${Date.now()}`,
    kind: "applicant_code",
    to: email,
    subject: "Your Ginnara application code",
    html: layout(brand, "Your code", h1("Your application code") + p("Enter this code on the website to start or continue your application to clean with Ginnara. It works once and expires in 1 hour.") + `<p style="margin:20px 0;font-size:34px;font-weight:800;letter-spacing:8px;color:${BRAND};">${esc(code)}</p>` + note("Didn't ask for this? You can ignore this email."), "Enter this code to continue your application."),
    text: textOf(["Your Ginnara application code", `Code: ${code}`, "It works once and expires in 1 hour."]),
  };
}

function appMail(kind: Email["kind"], key: string, a: AppMail, subject: string, title: string, body: string, brand: Brand, extra = ""): Email {
  return {
    key: `${kind}:${a.id}:${key}`,
    kind,
    to: a.email,
    subject,
    html: layout(brand, title, h1(esc(title)) + p(`Hi ${esc(first(a.name))},`) + body + extra + button(appUrl(brand), "View my application"), title),
    text: textOf([title, "", `Hi ${first(a.name)},`, body.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(), "", `View your application: ${appUrl(brand)}`]),
  };
}

export const appInfoRequested = (a: AppMail, message: string, docs: string[], key: string, brand: Brand) =>
  appMail("pro_app_info", key, a, "We need a little more information", "We need a little more information", p("Thanks for your application. Before we can finish reviewing it, please sign in and send us the following:") + note(esc(message).replace(/\n/g, "<br>")) + (docs.length ? p(`Documents to upload again: <strong>${docs.map(esc).join(", ")}</strong>`) : ""), brand);

export const appApproved = (a: AppMail, brand: Brand) =>
  appMail("pro_app_approved", "1", a, "Welcome to Ginnara — application approved", "Your application is approved", p("Great news: your application to clean with Ginnara has been approved. Our team will contact you shortly about your first jobs and next steps."), brand);

export const appRejected = (a: AppMail, reason: string, brand: Brand) =>
  appMail("pro_app_rejected", "1", a, "Your Ginnara application", "About your application", p("Thank you for your interest in working with Ginnara. After reviewing your application, we're unable to offer you a place at this time.") + (reason ? p(`<strong>Reason:</strong> ${esc(reason)}`) : ""), brand);

/* ---------------- Video interview (cleaner applicants) ---------------- */

const meetLine = (link: string) =>
  link
    ? p(`Join here at the time of your interview: <a href="${esc(link)}" style="color:#e85d2a;font-weight:700;">${esc(link)}</a>`)
    : p("We'll email you the video call link before your interview.");

export const appInterviewBooked = (a: AppMail, when: string, minutes: number, link: string, key: string, brand: Brand) =>
  appMail(
    "pro_app_interview",
    `booked:${key}`,
    a,
    "Your Ginnara video interview is booked",
    "Your video interview is booked",
    p(`Thanks for sending your documents. Your online interview is on <strong>${esc(when)}</strong> (UK time) and takes about ${minutes} minutes.`) +
      meetLine(link) +
      note("Please join from a quiet place with your camera on, and have your photo ID with you.") +
      p("Need a different time? You can change it once, up to 24 hours before, from your application page."),
    brand,
  );

export const appInterviewReminder = (a: AppMail, when: string, link: string, key: string, brand: Brand) =>
  appMail("pro_app_interview", `reminder:${key}`, a, "Reminder: your Ginnara interview", "Your interview is coming up", p(`This is a reminder of your online interview on <strong>${esc(when)}</strong> (UK time).`) + meetLine(link), brand);

export const adminInterviewBooked = (a: AppMail, when: string, moved: boolean, key: string, brand: Brand) =>
  adminEmail(`admin_interview:${a.id}:${key}`, "admin_interview", `${moved ? "Interview moved" : "Interview booked"} — ${a.name}`, [["Name", a.name], ["Email", a.email], ["When (UK time)", when]], brand, moved ? "A cleaner applicant moved their video interview." : "A cleaner applicant submitted their documents and booked a video interview.", `${brand.site}/admin#applications`);
