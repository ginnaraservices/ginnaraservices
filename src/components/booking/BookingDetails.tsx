"use client";

import { CalendarDays, Clock, Home, KeyRound, Mail, MapPin, Phone, Repeat, Sparkles, StickyNote, User } from "lucide-react";
import type { Booking } from "@/types";
import { Photo, StatusBadge } from "@/components/common/ui";
import { PriceLines, freqLabel } from "./PriceSummary";
import { extraById } from "@/lib/extras";
import { useStore } from "@/hooks/useStore";
import { collectedPence, endTime } from "@/lib/policy";
import { seriesLabel } from "@/lib/series";
import { formatDate, formatDateTime } from "@/lib/utils";
import { ProPhoto } from "@/components/common/ProPhoto";

export function BookingDetails({ booking, compact }: { booking: Booking; compact?: boolean }) {
  const services = useStore("services");
  const pros = useStore("pros");
  const service = services.find((s) => s.id === booking.serviceId);
  const pro = pros.find((p) => p.id === booking.proId);
  const o = booking.options;
  const row = "flex items-start gap-3 text-[15px]";
  const icon = "mt-0.5 size-4.5 shrink-0 text-brand";
  const end = endTime(booking.time, o.hours);

  return (
    <div className="grid gap-5 lg:grid-cols-[1.3fr_1fr]">
      <div className="space-y-5">
        <div className="flex items-center gap-4 rounded-3xl bg-white p-5 ring-1 ring-line">
          {service && (
            <span className="relative size-16 shrink-0 overflow-hidden rounded-2xl">
              <Photo src={service.image} alt="" fill sizes="64px" />
            </span>
          )}
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold tracking-wider text-muted uppercase">Ref {booking.ref}</p>
            <p className="text-xl font-extrabold">{booking.serviceName}</p>
          </div>
          <StatusBadge status={booking.status} />
        </div>

        <div className="grid gap-3 rounded-3xl bg-white p-5 ring-1 ring-line sm:grid-cols-2">
          <p className={row}>
            <CalendarDays className={icon} />
            {formatDate(booking.date, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
          </p>
          <p className={row}>
            <Clock className={icon} />
            {booking.time} – {end} ({o.hours}h)
          </p>
          <p className={`${row} sm:col-span-2`}>
            <MapPin className={icon} />
            {booking.address.unit ? `${booking.address.unit}, ` : ""}
            {booking.address.street}, {booking.address.city} {booking.address.postcode}
          </p>
          {booking.altTimes && booking.altTimes.length > 0 && !booking.proId && (
            <p className={`${row} sm:col-span-2`}>
              <Clock className={icon} />
              Also available at {[...booking.altTimes].sort().join(", ")} — we&apos;ll confirm the final time with your cleaner
            </p>
          )}
          <p className={row}>
            <Repeat className={icon} />
            {booking.series ? `${seriesLabel(booking)}${booking.series.days?.length ? ` (every ${booking.series.days.join(", ")})` : ""} — each visit can be moved or cancelled on its own` : freqLabel[o.frequency]}
          </p>
          <p className={row}>
            <Home className={icon} />
            {o.pets ? "Pets at home" : "No pets"}
          </p>
          <p className={row}>
            <Sparkles className={icon} />
            {o.supplies ? "Pro brings cleaning products" : "Customer's cleaning products"}
          </p>
          {(booking.parking || booking.accessNotes) && (
            <p className={`${row} sm:col-span-2`}>
              <KeyRound className={icon} />
              {[booking.parking ? "Free parking nearby" : "", booking.accessNotes ? `“${booking.accessNotes}”` : ""].filter(Boolean).join(" · ")}
            </p>
          )}
          {o.extras.length > 0 && (
            <p className={`${row} sm:col-span-2`}>
              <Sparkles className={icon} />
              Extras: {o.extras.map((e) => extraById(e)?.label).join(", ")}
            </p>
          )}
        </div>

        {!compact && (
          <div className="grid gap-3 rounded-3xl bg-white p-5 ring-1 ring-line sm:grid-cols-2">
            <p className={row}>
              <User className={icon} />
              {booking.customer.name}
            </p>
            <p className={row}>
              <Phone className={icon} />
              {booking.customer.phone}
            </p>
            <p className={`${row} sm:col-span-2 break-all`}>
              <Mail className={icon} />
              {booking.customer.email}
            </p>
            {booking.forWhom === "loved" && booking.recipient && (
              <p className={`${row} sm:col-span-2`}>
                <User className={icon} />
                For a loved one: {booking.recipient.name} · {booking.recipient.phone}
              </p>
            )}
            {booking.notes && (
              <p className={`${row} sm:col-span-2`}>
                <StickyNote className={icon} />“{booking.notes}”
              </p>
            )}
            {booking.paymentMethod && (
              <p className={`${row} sm:col-span-2`}>
                <Sparkles className={icon} />
                Payment: {booking.paymentMethod === "card" ? booking.card ?? (booking.cardMissing ? "Card — not added yet" : "Card") : "PayPal"}
                {booking.paymentStatus && booking.billing === "stripe" ? ` · ${PAY_TEXT[booking.paymentStatus]}` : ""}
              </p>
            )}
          </div>
        )}
      </div>

      <div className="space-y-5">
        <div className="rounded-3xl bg-white p-5 ring-1 ring-line">
          <p className="mb-4 font-extrabold">Price breakdown</p>
          <PriceLines price={booking.pricing} />
        </div>
        <div className="rounded-3xl bg-white p-5 ring-1 ring-line">
          <p className="mb-3 font-extrabold">Your cleaner</p>
          {pro ? (
            <div className="flex items-center gap-3">
              <span className="relative size-12 overflow-hidden rounded-full">
                <ProPhoto pro={pro} alt={pro.name} sizes="48px" />
              </span>
              <div>
                <p className="font-semibold">{pro.name}</p>
                <p className="text-sm text-muted">
                  ★ {pro.rating.toFixed(2)} · {pro.jobs} cleans
                </p>
              </div>
            </div>
          ) : (
            booking.status === "cancelled" ? (
              <p className="text-sm text-ink-soft">No cleaner assigned.</p>
            ) : (
              <div className="rounded-2xl bg-sun/20 p-4 text-sm">
                <p className="font-bold">Waiting for a cleaner</p>
                <p className="mt-1 text-ink-soft">
                  {booking.rescheduledAt
                    ? "This booking was moved to a new time, so our team is assigning a vetted cleaner for it. You'll see their name, photo and rating here."
                    : "Our team is assigning a vetted cleaner to your booking. We'll confirm within 12 hours of booking, and you'll see their name, photo and rating here."}
                </p>
              </div>
            )
          )}
        </div>
        <p className="px-1 text-xs text-muted">
          Booked {formatDateTime(booking.createdAt)}
          {booking.rescheduledAt && booking.rescheduledFrom ? ` · Rescheduled ${formatDateTime(booking.rescheduledAt)} (was ${formatDate(booking.rescheduledFrom.date)} at ${booking.rescheduledFrom.time})` : ""}
          {booking.lastRescheduleReason ? ` · Reason: “${booking.lastRescheduleReason}”` : ""}
          {booking.cancelledAt ? ` · Cancelled ${formatDateTime(booking.cancelledAt)}` : ""}
        </p>
        {booking.equipmentConfirmed && <p className="px-1 text-xs font-semibold text-ink-soft">🧹 Customer provides vacuum cleaner and mop</p>}
        {booking.status === "cancelled" && booking.cancellation ? (
          <CancellationInfo booking={booking} />
        ) : (
          booking.status === "cancelled" &&
          booking.refundPct !== undefined && (
            <p className="rounded-2xl bg-cream-2 px-4 py-3 text-sm">
              <span className="font-semibold">Cancellation: </span>
              {booking.refundPct === 100
                ? `full refund of £${(booking.refundAmount ?? 0).toFixed(2)}.`
                : booking.refundPct > 0
                  ? `${booking.refundPct}% refund of £${(booking.refundAmount ?? 0).toFixed(2)} · late-cancellation fee £${(booking.cancellationFee ?? 0).toFixed(2)}.`
                  : `cancelled less than 4 hours before — no refund, £${(booking.cancellationFee ?? 0).toFixed(2)} charged.`}
            </p>
          )
        )}
      </div>
    </div>
  );
}

const REFUND_TEXT: Record<string, string> = {
  not_applicable: "No refund needed",
  pending: "Pending — on its way back to your card",
  processing: "Processing",
  completed: "Refunded",
  failed: "Delayed — our team is sorting it out",
};
const PAY_TEXT: Record<string, string> = { authorised: "Not due yet", processing: "Taking payment", requires_action: "Waiting for you to confirm", expired: "Not paid — cancelled", voided: "Not charged", paid: "Paid", failed: "Payment failed", refunded: "Refunded", partially_refunded: "Partly refunded" };
const TYPE_TEXT = { one_off: "One-off booking", single_visit: "One cleaning of a repeat plan (plan continues)", plan: "Whole repeat plan cancelled" } as const;

/** Full cancellation & refund breakdown (customer and admin) */
function CancellationInfo({ booking: b }: { booking: Booking }) {
  const c = b.cancellation!;
  const r = b.refund;
  const p = (n?: number) => `£${((n ?? 0) / 100).toFixed(2)}`;
  const rows: [string, string][] = [
    ["Cancelled", `${formatDateTime(c.at)} by ${c.by === "customer" ? "the customer" : c.by === "admin" ? `Ginnara${c.byName ? ` (${c.byName})` : ""}` : "the system"}`],
    ["Type", TYPE_TEXT[c.type]],
    ["Was scheduled", `${formatDate(b.date)} at ${b.time}`],
    ["Notice given", c.hoursBefore >= 1 ? `${Math.floor(c.hoursBefore)} hours before` : `${Math.max(0, Math.round(c.hoursBefore * 60))} minutes before`],
    ["Booking amount", `£${b.pricing.total.toFixed(2)}`],
    ["Payment", PAY_TEXT[b.paymentStatus ?? "authorised"] + (b.payment?.amountPence ? ` (${p(collectedPence(b))} collected${b.extraPayments?.length ? `, incl. ${p(b.extraPayments.reduce((n, x) => n + x.amountPence, 0))} for extra hours` : ""})` : "")],
    ["Refund", `${r?.pct ?? b.refundPct ?? 0}% · ${p(r?.amountPence)}`],
    ["Cancellation fee", `${p(r?.feePence)}${c.feeUncollected ? " (not collected)" : ""}`],
    ["Refund status", REFUND_TEXT[r?.status ?? "not_applicable"]],
  ];
  if (r?.providerRef) rows.push(["Refund reference", r.providerRef]);
  if (c.fullRefundOverride) rows.push(["Policy", "Full refund — cancelled by Ginnara"]);
  if (c.reason) rows.push(["Reason", c.reason]);
  return (
    <div className="rounded-2xl bg-cream-2 px-4 py-3 text-sm">
      <p className="mb-1 font-semibold">Cancellation &amp; refund</p>
      <dl className="space-y-1">
        {rows.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-4">
            <dt className="text-ink-soft">{k}</dt>
            <dd className="text-right font-semibold">{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
