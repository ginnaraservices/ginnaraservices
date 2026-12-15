"use client";

import { ArrowRight, CalendarClock, CalendarX, History, PoundSterling, UserCheck, UserMinus, UserX } from "lucide-react";
import { useEffect, useState } from "react";
import type { BookingEvent, Pro } from "@/types";
import { bookingHistoryAction } from "@/lib/actions/bookings";
import { formatDate, formatDateTime } from "@/lib/utils";

const when = (date?: string, time?: string) => (date ? `${formatDate(date, { weekday: "short", day: "numeric", month: "short" })}${time ? ` ${time}` : ""}` : time ?? "");

/**
 * Change history of a booking (reschedules and cleaner changes), newest first.
 * `pros` is only passed in the admin, so cleaner names can be shown there.
 */
export function BookingHistory({ bookingRef, version, pros, audience = "customer" }: { bookingRef: string; version?: string; pros?: Pro[]; audience?: "customer" | "admin" }) {
  const [events, setEvents] = useState<BookingEvent[] | null>(null);

  useEffect(() => {
    let live = true;
    bookingHistoryAction(bookingRef).then((list) => live && setEvents(list));
    return () => {
      live = false;
    };
  }, [bookingRef, version]);

  if (!events || events.length === 0) return null;
  const name = (id?: string) => (id ? pros?.find((p) => p.id === id)?.name ?? "a cleaner" : "");

  return (
    <section className="rounded-3xl border border-line bg-white p-5">
      <h3 className="flex items-center gap-2 font-extrabold">
        <History className="size-4 text-brand" /> Change history
      </h3>
      <ol className="mt-3 space-y-3">
        {events.map((e) => {
          const Icon = e.kind === "rescheduled" ? CalendarClock : e.kind === "cancelled" ? CalendarX : e.kind === "charged" || e.kind === "refund_updated" ? PoundSterling : e.kind === "unassigned" ? UserMinus : UserCheck;
          let title = "";
          let detail = "";
          const hrs = e.kind === "rescheduled" && (e.details as { change?: string } | undefined)?.change === "hours" ? (e.details as { hours_from: number; hours_to: number; old_total: number; new_total: number }) : null;
          if (hrs) {
            title = audience === "admin" ? `Hours changed by ${e.actorName ?? "customer"}` : e.actorRole && e.actorRole !== "customer" ? "Hours changed by Ginnara" : "You changed the hours";
            detail = `${hrs.hours_from}h → ${hrs.hours_to}h · £${Number(hrs.old_total).toFixed(2)} → £${Number(hrs.new_total).toFixed(2)}`;
            if (e.partnerOutcome === "removed") detail += audience === "admin" ? ` · ${name(e.prevProId)} released` : " · we're finding a cleaner for the new length";
          } else if (e.kind === "rescheduled") {
            title = audience === "admin" ? `Rescheduled by ${e.actorName ?? "customer"}` : e.actorRole && e.actorRole !== "customer" ? "Rescheduled by Ginnara" : "You rescheduled";
            if (audience === "admin") {
              detail = e.partnerOutcome === "retained" ? `${name(e.prevProId)} kept — free at the new time` : e.partnerOutcome === "removed" ? `${name(e.prevProId)} released — booking sent to “Needs a cleaner”` : "No cleaner was assigned yet";
            } else {
              detail = e.partnerOutcome === "retained" ? "Your cleaner is free and stays the same" : e.partnerOutcome === "removed" ? "We're finding a cleaner for the new time" : "";
            }
          } else if (e.kind === "cancelled") {
            title = audience === "admin" ? `Cancelled by ${e.actorName ?? "customer"}` : e.actorRole && e.actorRole !== "customer" ? "Cancelled by Ginnara" : "You cancelled";
          } else if (e.kind === "charged") {
            title = "Payment taken";
          } else if (e.kind === "refund_updated") {
            title = "Refund updated";
          } else if (e.kind === "unassigned") {
            title = audience === "admin" ? `Cleaner ${name(e.prevProId)} removed` : "Cleaner changed";
            detail = audience === "admin" ? `By ${e.actorName ?? "admin"}` : "We're finding a cleaner for your booking";
          } else {
            title = audience === "admin" ? `${e.kind === "reassigned" ? "Cleaner replaced with" : "Assigned"} ${name(e.newProId)}` : e.kind === "reassigned" ? "New cleaner assigned" : "Cleaner assigned";
            detail = audience === "admin" ? `By ${e.actorName ?? "admin"}${e.prevTime !== e.newTime ? ` · time set to ${e.newTime}` : ""}` : `For ${when(e.newDate, e.newTime)}`;
          }
          return (
            <li key={e.id} className="flex gap-3 text-sm">
              <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-cream-2">
                {e.partnerOutcome === "removed" && e.kind === "rescheduled" ? <UserX className="size-3.5 text-[#9a6b00]" /> : <Icon className="size-3.5 text-brand" />}
              </span>
              <span className="min-w-0">
                <span className="block font-semibold">{title}</span>
                {e.kind === "rescheduled" && !hrs && (
                  <span className="flex flex-wrap items-center gap-1 text-ink-soft">
                    <span className="line-through decoration-muted">{when(e.prevDate, e.prevTime)}</span>
                    <ArrowRight className="size-3.5" />
                    <span className="font-semibold text-ink">{when(e.newDate, e.newTime)}</span>
                  </span>
                )}
                {detail && <span className="block text-ink-soft">{detail}</span>}
                {e.reason && <span className="block text-ink-soft italic">“{e.reason}”</span>}
                <span className="block text-xs text-muted">{formatDateTime(e.createdAt)}</span>
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
