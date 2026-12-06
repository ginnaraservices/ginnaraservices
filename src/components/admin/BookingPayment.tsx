"use client";

import { AlertTriangle, CreditCard, RefreshCw } from "lucide-react";
import { useState } from "react";
import type { Booking } from "@/types";
import { Button } from "@/components/common/Button";
import { useToast } from "@/components/common/Toast";
import { adminRetryChargeAction } from "@/lib/actions/admin";
import { upsertLocal } from "@/lib/storage";
import { formatDateTime, gbp2 } from "@/lib/utils";

/** Card payment box in the admin booking window: which card, what happened, and "charge again" after a failure */
export function BookingPayment({ booking: b }: { booking: Booking }) {
  const [busy, setBusy] = useState(false);
  const { success, error } = useToast();
  if (b.billing !== "stripe") return null;
  const p = b.payment;
  const failed = b.paymentStatus === "failed";
  const retry = async () => {
    setBusy(true);
    const r = await adminRetryChargeAction(b.ref).catch(() => null);
    setBusy(false);
    if (!r?.ok) return error("Couldn't charge the card", r?.error ?? "Please try again.");
    upsertLocal("bookings", r.booking);
    if (r.result === "paid") success("Payment taken", `${gbp2(r.booking.pricing.total)} charged to ${r.booking.card ?? "the card"}.`);
    else error("The card was declined again", r.booking.payment?.failureReason ?? "Ask the customer to pay from their account (Pay now).");
  };
  return (
    <div className={failed ? "rounded-2xl bg-danger/10 p-4 text-sm" : "rounded-2xl bg-cream-2 p-4 text-sm"}>
      <p className="flex flex-wrap items-center gap-2 font-semibold">
        <CreditCard className="size-4" /> {b.card ?? (b.cardMissing ? "No card yet — the customer must add one in their account" : "Card")}
      </p>
      {p?.chargedAt && b.paymentStatus !== "failed" && (
        <p className="mt-1 text-ink-soft">
          Charged {gbp2(p.amountPence / 100)} on {formatDateTime(p.chargedAt)}
          {p.intentId ? ` · Stripe ${p.intentId}` : ""}
        </p>
      )}
      {b.paymentStatus === "processing" && <p className="mt-1 text-ink-soft">Taking the payment right now…</p>}
      {failed && (
        <div className="mt-2 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="flex items-start gap-2 text-danger">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <span>
              {b.status === "cancelled" ? "Cancellation fee not collected" : "Payment failed"}: {p?.failureReason ?? "the card was declined"}. The customer was emailed a Pay now link.
            </span>
          </p>
          {b.status !== "cancelled" && (
            <Button size="sm" variant="outline" loading={busy} icon={<RefreshCw className="size-4" />} onClick={retry}>
              Charge card again
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
