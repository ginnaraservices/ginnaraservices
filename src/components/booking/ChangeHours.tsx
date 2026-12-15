"use client";

import { useState } from "react";
import type { Booking } from "@/types";
import { Button } from "@/components/common/Button";
import { Select } from "@/components/common/Field";
import { Modal } from "@/components/common/Modal";
import { useToast } from "@/components/common/Toast";
import { useStore } from "@/hooks/useStore";
import { adminChangeHoursAction, adminQuoteHoursAction } from "@/lib/actions/admin";
import { upsertLocal } from "@/lib/storage";
import { formatDate, gbp2 } from "@/lib/utils";

const MAX_HOURS = 12;
const fmt = (h: number) => `${h} ${h === 1 ? "hour" : "hours"}`;

type Quote = { hoursTo: number; oldTotal: number; newTotal: number; payNowPence: number; refundPence: number; paid: boolean; visits: number; futureTotal?: number };

/**
 * Admin: change how long a booking is (more or fewer hours). Customers add hours in Reschedule instead.
 * The new price is worked out on the server and shown before anything is saved.
 */
export function ChangeHours({ booking, onClose }: { booking: Booking; admin?: boolean; onClose: () => void }) {
  const admin = true;
  const { success, info } = useToast();
  const service = useStore("services").find((s) => s.id === booking.serviceId);
  const [hours, setHours] = useState("");
  const [scope, setScope] = useState<"one" | "future">("one");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const repeat = !!booking.series && booking.series.frequency !== "once";

  const min = admin ? (service?.minHours ?? 1) : booking.options.hours + 0.5;
  const choices: number[] = [];
  for (let h = min; h <= MAX_HOURS; h += 0.5) if (h !== booking.options.hours) choices.push(h);

  const ask = async (h: string, s: "one" | "future") => {
    setQuote(null);
    setError("");
    if (!h) return;
    setLoading(true);
    const r = await adminQuoteHoursAction(booking.ref, Number(h), s).catch(() => ({ ok: false as const, error: "Please check your connection and try again." }));
    setLoading(false);
    if (!r.ok) return setError(r.error);
    setQuote(r);
  };

  const save = async () => {
    setSaving(true);
    const r = await adminChangeHoursAction(booking.ref, Number(hours), repeat ? scope : "one").catch(() => ({ ok: false as const, error: "Please check your connection and try again." }));
    setSaving(false);
    if (!r.ok) return setError(r.error);
    r.bookings.forEach((b) => upsertLocal("bookings", b));
    success(r.changed > 1 ? `${r.changed} visits now ${fmt(Number(hours))}` : `Booking now ${fmt(Number(hours))}`, `New price ${gbp2(r.booking.pricing.total)}.`);
    if (r.partner === "removed") info(admin ? "Assign another cleaner" : "Finding your cleaner", admin ? "The cleaner isn't free for the new length." : "Your previous cleaner isn't free for the longer time. We'll assign another vetted cleaner.");
    onClose();
  };

  if (service?.packages?.length) {
    return (
      <Modal open onClose={onClose} title="Change hours" size="sm" footer={<Button onClick={onClose}>OK</Button>}>
        <p className="text-[15px] text-ink-soft">{booking.serviceName} has a fixed price by property size, so its hours can&apos;t be changed.</p>
      </Modal>
    );
  }

  const diff = quote ? quote.newTotal - quote.oldTotal : 0;
  return (
    <Modal
      open
      onClose={saving ? () => undefined : onClose}
      title="Change hours"
      description={`${booking.serviceName} · ${formatDate(booking.date)} at ${booking.time} · now ${fmt(booking.options.hours)}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Go back
          </Button>
          <Button loading={saving} disabled={!quote || loading} onClick={save}>
            {hours ? `Change to ${fmt(Number(hours))}` : "Change hours"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {choices.length === 0 ? (
          <p className="text-[15px] text-ink-soft">This booking is already the longest we offer ({fmt(MAX_HOURS)}).</p>
        ) : (
          <Select
            label={admin ? "New length" : "How many hours do you need?"}
            name="new-hours"
            value={hours}
            placeholder="Choose hours"
            options={choices.map((h) => ({ value: String(h), label: `${fmt(h)}${h > booking.options.hours ? ` (+${h - booking.options.hours}h)` : ` (−${booking.options.hours - h}h)`}` }))}
            onChange={(e) => {
              setHours(e.target.value);
              ask(e.target.value, scope);
            }}
          />
        )}
        {!admin && <p className="text-sm text-ink-soft">You can add time here. To shorten a booking, please contact us.</p>}

        {repeat && (
          <fieldset className="space-y-2 text-sm">
            <legend className="mb-1 font-semibold">This is part of a regular plan</legend>
            {(
              [
                ["one", "Change only this visit"],
                ["future", "Change this and all later visits"],
              ] as const
            ).map(([v, label]) => (
              <label key={v} className="flex cursor-pointer items-center gap-3 rounded-2xl border border-line px-4 py-3">
                <input
                  type="radio"
                  name="ch-scope"
                  checked={scope === v}
                  onChange={() => {
                    setScope(v);
                    ask(hours, v);
                  }}
                  className="size-4"
                />{" "}
                {label}
              </label>
            ))}
          </fieldset>
        )}

        {loading && <p className="text-sm text-muted">Working out the new price…</p>}
        {quote && (
          <div className="space-y-2 rounded-2xl bg-cream-2 p-4 text-[15px]">
            <p className="flex justify-between">
              <span className="text-ink-soft">Price now</span>
              <span className="text-ink-soft line-through">{gbp2(quote.oldTotal)}</span>
            </p>
            <p className="flex justify-between font-bold">
              <span>New price</span>
              <span>
                {gbp2(quote.newTotal)} <span className="text-sm font-semibold text-ink-soft">({diff >= 0 ? "+" : "−"}{gbp2(Math.abs(diff))})</span>
              </span>
            </p>
            {quote.visits > 1 && quote.futureTotal !== undefined && <p className="text-sm text-ink-soft">Your {quote.visits - 1} later visit(s) will each be {gbp2(quote.futureTotal)}.</p>}
            <p className="text-sm text-ink-soft">
              {quote.payNowPence > 0
                ? `Already paid ${gbp2(quote.oldTotal)}, so only the difference of ${gbp2(quote.payNowPence / 100)} is charged to the customer's saved card now.`
                : quote.refundPence > 0
                  ? `Already paid, so ${gbp2(quote.refundPence / 100)} is refunded to the customer's card now.`
                  : booking.billing === "stripe"
                    ? "Not charged yet: the new price is taken from the saved card 24 hours before the cleaning, as usual."
                    : "The new price replaces the old one."}
            </p>
            {booking.proId && <p className="text-sm text-ink-soft">If the cleaner isn&apos;t free for the new length, {admin ? "they'll be removed so you can assign another one." : "we'll assign another vetted cleaner."}</p>}
          </div>
        )}
        {error && (
          <p role="alert" className="text-sm font-medium text-danger">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}
