"use client";

import { AlertTriangle, CheckCircle2, Clock, UserCheck, UserMinus } from "lucide-react";
import { useState } from "react";
import type { Booking } from "@/types";
import { Button } from "@/components/common/Button";
import { useToast } from "@/components/common/Toast";
import { Badge, Photo } from "@/components/common/ui";
import { useStore } from "@/hooks/useStore";
import { assignPartnerAction, unassignPartnerAction } from "@/lib/actions/admin";
import { customerTimes, isUrgent, partnerWarnings } from "@/lib/assign";
import { POLICY } from "@/lib/policy";
import { upsertLocal } from "@/lib/storage";
import { cn, formatDate, formatDateTime } from "@/lib/utils";

/** Admin panel inside a booking: pick one of the customer's times, then a partner. */
export function AssignPartner({ booking }: { booking: Booking }) {
  const pros = useStore("pros");
  const bookings = useStore("bookings");
  const { success, error } = useToast();
  const times = customerTimes(booking);
  const [time, setTime] = useState(booking.time);
  const [proId, setProId] = useState(booking.proId ?? "");
  const [busy, setBusy] = useState(false);
  const assigned = pros.find((p) => p.id === booking.proId);
  const open = booking.status === "pending" || booking.status === "confirmed";

  const candidates = pros
    .filter((p) => p.status === "approved")
    .map((p) => ({ pro: p, warnings: partnerWarnings(p, booking, time, bookings) }))
    .sort((a, b) => a.warnings.length - b.warnings.length || a.pro.name.localeCompare(b.pro.name));

  if (!open) {
    return assigned ? (
      <p className="flex items-center gap-2 rounded-2xl bg-cream-2 px-4 py-3 text-sm">
        <UserCheck className="size-4 text-success" /> Partner: <strong>{assigned.name}</strong>
      </p>
    ) : null;
  }

  const save = async () => {
    if (!proId) return error("Choose a partner");
    setBusy(true);
    const res = await assignPartnerAction(booking.ref, proId, time);
    setBusy(false);
    if (!res.ok) return error("Couldn't assign", res.error);
    upsertLocal("bookings", res.booking);
    success("Partner assigned", `${pros.find((p) => p.id === proId)?.name} · ${formatDate(booking.date)} at ${time}. The customer can now see their partner.`);
  };

  const remove = async () => {
    setBusy(true);
    const res = await unassignPartnerAction(booking.ref);
    setBusy(false);
    if (!res.ok) return error("Couldn't remove partner", res.error);
    upsertLocal("bookings", res.booking);
    setProId("");
    success("Partner removed", "The booking is waiting for a partner again.");
  };

  return (
    <section className={cn("rounded-3xl border-2 p-5", booking.proId ? "border-line" : isUrgent(booking) ? "border-danger" : "border-sun")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-lg font-extrabold">
          <UserCheck className="size-5 text-brand" /> {booking.proId ? "Partner" : "Assign a partner"}
        </h3>
        {booking.proId ? (
          <Badge tone="success">Confirmed{booking.assignedAt ? ` · ${formatDateTime(booking.assignedAt)}` : ""}</Badge>
        ) : isUrgent(booking) ? (
          <Badge tone="danger">Urgent — starts within {POLICY.confirmWithinHours}h</Badge>
        ) : (
          <Badge tone="warning">Waiting for a partner · booked {formatDateTime(booking.createdAt)}</Badge>
        )}
      </div>

      <p className="mt-4 mb-2 text-sm font-bold">1. Time ({formatDate(booking.date, { weekday: "long", day: "numeric", month: "long" })})</p>
      <div className="flex flex-wrap gap-2">
        {times.map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTime(t)}
            aria-pressed={time === t}
            className={cn("flex items-center gap-1.5 rounded-full border-2 px-4 py-2 text-sm font-semibold transition", time === t ? "border-brand bg-brand text-white" : "border-line bg-white hover:border-ink")}
          >
            <Clock className="size-3.5" /> {t}
            {t === (booking.requestedTimes?.[0] ?? booking.time) && <span className="text-xs opacity-80">(first choice)</span>}
          </button>
        ))}
      </div>
      {times.length > 1 && <p className="mt-1.5 text-xs text-muted">The customer said they can do any of these times.</p>}

      <p className="mt-5 mb-2 text-sm font-bold">2. Partner</p>
      {candidates.length === 0 ? (
        <p className="rounded-2xl bg-cream-2 px-4 py-3 text-sm text-ink-soft">No approved partners yet. Approve applications in Professionals first.</p>
      ) : (
        <ul className="max-h-72 space-y-2 overflow-y-auto pr-1">
          {candidates.map(({ pro, warnings }) => (
            <li key={pro.id}>
              <button
                type="button"
                onClick={() => setProId(pro.id)}
                aria-pressed={proId === pro.id}
                className={cn("flex w-full items-start gap-3 rounded-2xl border-2 p-3 text-left transition", proId === pro.id ? "border-brand bg-brand/5" : "border-line bg-white hover:border-ink")}
              >
                <span className="relative size-10 shrink-0 overflow-hidden rounded-full">
                  <Photo src={pro.avatar} alt="" fill sizes="40px" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2 font-semibold">
                    {pro.name}
                    {pro.id === booking.proId && <Badge tone="success">Current</Badge>}
                  </span>
                  <span className="block text-xs text-muted">
                    Home {pro.postcode} · {pro.jobs} jobs{pro.rating ? ` · ★ ${pro.rating.toFixed(1)}` : ""}
                  </span>
                  {warnings.length ? (
                    <span className="mt-1 flex flex-wrap gap-1">
                      {warnings.map((w) => (
                        <span key={w} className="inline-flex items-center gap-1 rounded-full bg-danger/10 px-2 py-0.5 text-[11px] font-semibold text-danger">
                          <AlertTriangle className="size-3" /> {w}
                        </span>
                      ))}
                    </span>
                  ) : (
                    <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-success/10 px-2 py-0.5 text-[11px] font-semibold text-success">
                      <CheckCircle2 className="size-3" /> Free at {time}
                    </span>
                  )}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-5 flex flex-wrap gap-2">
        <Button onClick={save} loading={busy} disabled={!proId || (proId === booking.proId && time === booking.time)} icon={<UserCheck className="size-4" />}>
          {booking.proId ? "Save changes" : "Assign & confirm"}
        </Button>
        {booking.proId && (
          <Button variant="ghost" onClick={remove} disabled={busy} icon={<UserMinus className="size-4" />}>
            Remove partner
          </Button>
        )}
      </div>
    </section>
  );
}
