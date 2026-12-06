"use client";

import { useState } from "react";
import type { Booking } from "@/types";
import { Button } from "@/components/common/Button";
import { Textarea } from "@/components/common/Field";
import { Modal } from "@/components/common/Modal";
import { useToast } from "@/components/common/Toast";
import { adminRescheduleAction } from "@/lib/actions/admin";
import { upsertLocal } from "@/lib/storage";
import { formatDate } from "@/lib/utils";
import { DateTimeFields } from "./NewBooking";

/** Admin moves a booking to another date or time for the customer */
export function MoveBooking({ booking, onClose }: { booking: Booking; onClose: () => void }) {
  const { success, error } = useToast();
  const [to, setTo] = useState({ date: booking.date, time: "" });
  const [reason, setReason] = useState("");
  const [scope, setScope] = useState<"one" | "future">("one");
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    const r = await adminRescheduleAction(booking.ref, to.date, to.time, reason, scope).catch(() => ({ ok: false as const, error: "Please check your connection and try again." }));
    setBusy(false);
    if (!r.ok) return error("Couldn't move the booking", r.error);
    r.bookings.forEach((b) => upsertLocal("bookings", b));
    success(r.moved > 1 ? `${r.moved} visits moved` : "Booking moved", r.partner === "retained" ? "The same cleaner is free and stays assigned." : r.partner === "removed" ? "The cleaner isn't free at the new time. Please assign another one." : `${formatDate(to.date)} at ${to.time}`);
    onClose();
  };

  return (
    <Modal
      open
      onClose={busy ? () => undefined : onClose}
      title="Change date or time"
      description={`${booking.customer.name} · now ${formatDate(booking.date)} at ${booking.time}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Go back
          </Button>
          <Button loading={busy} disabled={!to.date || !to.time || (to.date === booking.date && to.time === booking.time)} onClick={save}>
            Move booking
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <DateTimeFields date={to.date} time={to.time} onChange={(v) => setTo((t) => ({ ...t, ...v }))} />
        {booking.series && (
          <fieldset className="space-y-2 text-sm">
            <legend className="mb-1 font-semibold">This is part of a regular plan</legend>
            {(
              [
                ["one", "Move only this visit"],
                ["future", "Move this and all later visits"],
              ] as const
            ).map(([v, label]) => (
              <label key={v} className="flex cursor-pointer items-center gap-3 rounded-2xl border border-line px-4 py-3">
                <input type="radio" name="mb-scope" checked={scope === v} onChange={() => setScope(v)} className="size-4" /> {label}
              </label>
            ))}
          </fieldset>
        )}
        <Textarea label="Reason" optional name="mb-reason" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} className="min-h-16" />
        <p className="text-sm text-ink-soft">The price stays the same, and the customer gets an email with the new time.</p>
      </div>
    </Modal>
  );
}
