"use client";

import { AlertTriangle, Ban, CalendarClock, CheckCircle2, ChevronDown, Clock, MapPin, MessageCircle, UserCheck, UserMinus } from "lucide-react";
import { useState } from "react";
import type { Booking, Pro } from "@/types";
import { Button, LinkButton } from "@/components/common/Button";
import { useToast } from "@/components/common/Toast";
import { Badge } from "@/components/common/ui";
import { BookingHistory } from "@/components/booking/BookingHistory";
import { useStore } from "@/hooks/useStore";
import { assignPartnerAction, unassignPartnerAction } from "@/lib/actions/admin";
import { BUFFER_MINUTES, customerTimes, DAY_END, DAY_START, endTime, fromMinutes, isUrgent, overlappingJobs, partnerChecks, partnerJobs, toMinutes, WEEKDAY } from "@/lib/assign";
import { POLICY } from "@/lib/policy";
import { seriesLabel } from "@/lib/series";
import { whatsappHref } from "@/lib/services";
import { upsertLocal } from "@/lib/storage";
import { addDays, cn, formatDate, formatDateTime, fromISODate, toISODate } from "@/lib/utils";
import { ProPhoto } from "@/components/common/ProPhoto";

const WEEK = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** Admin panel inside a booking: pick one of the customer's times, then a cleaner (with their schedule). */
export function AssignPartner({ booking }: { booking: Booking }) {
  const pros = useStore("pros");
  const bookings = useStore("bookings");
  const { success, error, info } = useToast();
  const times = customerTimes(booking);
  const [time, setTime] = useState(booking.time);
  const [proId, setProId] = useState(booking.proId ?? "");
  const [openId, setOpenId] = useState<string | null>(booking.proId ?? null);
  const [busy, setBusy] = useState(false);
  const [alsoFuture, setAlsoFuture] = useState(!!booking.series);
  const laterVisits = booking.series ? bookings.filter((x) => x.series?.id === booking.series!.id && x.series.index > booking.series!.index && (x.status === "pending" || x.status === "confirmed")).length : 0;
  const assigned = pros.find((p) => p.id === booking.proId);
  const open = booking.status === "pending" || booking.status === "confirmed";
  const version = `${booking.date}|${booking.time}|${booking.proId ?? ""}`;

  const candidates = pros
    .filter((p) => p.status === "approved")
    .map((p) => ({ pro: p, check: partnerChecks(p, booking, time, bookings), dayJobs: partnerJobs(p.id, booking.date, bookings, booking.ref) }))
    .sort((a, b) => a.check.hard.length - b.check.hard.length || a.check.soft.length - b.check.soft.length || a.dayJobs.length - b.dayJobs.length || a.pro.name.localeCompare(b.pro.name));
  const selected = candidates.find((c) => c.pro.id === proId);

  if (!open) {
    return (
      <div className="space-y-4">
        {assigned && (
          <p className="flex items-center gap-2 rounded-2xl bg-cream-2 px-4 py-3 text-sm">
            <UserCheck className="size-4 text-success" /> Partner: <strong>{assigned.name}</strong>
          </p>
        )}
        <BookingHistory bookingRef={booking.ref} version={version} pros={pros} audience="admin" />
      </div>
    );
  }

  const save = async () => {
    if (!proId) return error("Choose a cleaner");
    setBusy(true);
    const res = await assignPartnerAction(booking.ref, proId, time, alsoFuture && laterVisits > 0);
    setBusy(false);
    if (!res.ok) return error("Couldn't assign", res.error);
    upsertLocal("bookings", res.booking);
    res.others?.forEach((x) => upsertLocal("bookings", x));
    success(
      "Cleaner assigned",
      `${pros.find((p) => p.id === proId)?.name} · ${formatDate(booking.date)} at ${time}${res.others?.length ? ` + ${res.others.length} later visit(s)` : ""}. The customer can now see their cleaner.`,
    );
    if (res.skipped?.length) info(`${res.skipped.length} later visit(s) not assigned`, `Cleaner not free: ${res.skipped.slice(0, 3).join(" · ")}${res.skipped.length > 3 ? " …" : ""}`);
    if (res.warnings.length) info("Heads up", res.warnings.join("; "));
  };

  const remove = async () => {
    setBusy(true);
    const res = await unassignPartnerAction(booking.ref);
    setBusy(false);
    if (!res.ok) return error("Couldn't remove cleaner", res.error);
    upsertLocal("bookings", res.booking);
    setProId("");
    success("Cleaner removed", "The booking is back in the Needs a cleaner queue.");
  };

  return (
    <div className="space-y-4">
      <section className={cn("rounded-3xl border-2 p-5", booking.proId ? "border-line" : isUrgent(booking) ? "border-danger" : "border-sun")}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex flex-wrap items-center gap-2 text-lg font-extrabold">
            <UserCheck className="size-5 text-brand" /> {booking.proId ? "Cleaner" : "Assign a cleaner"}
            {booking.series && <span className="rounded-full bg-brand/10 px-2.5 py-0.5 text-xs font-bold text-brand">{seriesLabel(booking)}</span>}
          </h3>
          {booking.proId ? (
            <Badge tone="success">Assigned{booking.assignedAt ? ` · ${formatDateTime(booking.assignedAt)}` : ""}</Badge>
          ) : isUrgent(booking) ? (
            <Badge tone="danger">Urgent — starts within {POLICY.confirmWithinHours}h</Badge>
          ) : (
            <Badge tone="warning">Needs a cleaner · booked {formatDateTime(booking.createdAt)}</Badge>
          )}
        </div>

        {booking.rescheduledFrom && (
          <div className="mt-3 rounded-2xl bg-sun/20 px-4 py-3 text-sm">
            <p className="flex items-center gap-2 font-semibold">
              <CalendarClock className="size-4" /> Rescheduled{booking.rescheduleCount && booking.rescheduleCount > 1 ? ` (${booking.rescheduleCount} times)` : ""}
            </p>
            <p className="mt-0.5 text-ink-soft">
              From {formatDate(booking.rescheduledFrom.date, { weekday: "short", day: "numeric", month: "short" })} {booking.rescheduledFrom.time} to{" "}
              <strong className="text-ink">
                {formatDate(booking.date, { weekday: "short", day: "numeric", month: "short" })} {booking.time}
              </strong>
              {booking.rescheduledAt ? ` · ${formatDateTime(booking.rescheduledAt)}` : ""}
            </p>
            {booking.lastRescheduleReason && <p className="mt-0.5 text-ink-soft italic">“{booking.lastRescheduleReason}”</p>}
          </div>
        )}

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
              <Clock className="size-3.5" /> {t}–{endTime({ time: t, options: booking.options })}
              {t === (booking.requestedTimes?.[0] ?? booking.time) && <span className="text-xs opacity-80">(first choice)</span>}
            </button>
          ))}
        </div>
        {times.length > 1 && <p className="mt-1.5 text-xs text-muted">The customer said they can do any of these times.</p>}

        <p className="mt-5 mb-2 text-sm font-bold">2. Cleaner</p>
        {candidates.length === 0 ? (
          <p className="rounded-2xl bg-cream-2 px-4 py-3 text-sm text-ink-soft">No approved cleaners yet. Approve applications in Cleaners first.</p>
        ) : (
          <ul className="space-y-2">
            {candidates.map(({ pro, check, dayJobs }) => {
              const blocked = check.hard.length > 0;
              const expanded = openId === pro.id;
              return (
                <li key={pro.id} className={cn("rounded-2xl border-2 transition", proId === pro.id ? "border-brand bg-brand/5" : "border-line bg-white", blocked && "bg-cream-2/50")}>
                  <div className="flex items-start gap-3 p-3">
                    <button
                      type="button"
                      onClick={() => {
                        if (blocked) return;
                        setProId(pro.id);
                        setOpenId(pro.id);
                      }}
                      disabled={blocked}
                      aria-pressed={proId === pro.id}
                      className={cn("flex min-w-0 flex-1 items-start gap-3 text-left", blocked && "cursor-not-allowed")}
                    >
                      <span className={cn("relative size-10 shrink-0 overflow-hidden rounded-full", blocked && "opacity-50 grayscale")}>
                        <ProPhoto pro={pro} sizes="40px" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-2 font-semibold">
                          {pro.name}
                          {pro.id === booking.proId && <Badge tone="success">Current</Badge>}
                        </span>
                        <span className="block text-xs text-muted">
                          Home {pro.postcode} · {pro.jobs} jobs{pro.rating ? ` · ★ ${pro.rating.toFixed(1)}` : ""} · {dayJobs.length ? `${dayJobs.length} job${dayJobs.length > 1 ? "s" : ""} that day` : "no other jobs that day"}
                        </span>
                        <span className="mt-1 flex flex-wrap gap-1">
                          {check.hard.map((w) => (
                            <span key={w} className="inline-flex items-center gap-1 rounded-full bg-danger/10 px-2 py-0.5 text-[11px] font-semibold text-danger">
                              <Ban className="size-3" /> {w}
                            </span>
                          ))}
                          {check.soft.map((w) => (
                            <span key={w} className="inline-flex items-center gap-1 rounded-full bg-sun/30 px-2 py-0.5 text-[11px] font-semibold text-[#7a5500]">
                              <AlertTriangle className="size-3" /> {w}
                            </span>
                          ))}
                          {!blocked && !check.soft.length && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-success/10 px-2 py-0.5 text-[11px] font-semibold text-success">
                              <CheckCircle2 className="size-3" /> Free at {time}
                            </span>
                          )}
                        </span>
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setOpenId(expanded ? null : pro.id)}
                      aria-expanded={expanded}
                      className="flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1.5 text-xs font-bold text-ink-soft hover:bg-cream"
                    >
                      Schedule <ChevronDown className={cn("size-3.5 transition", expanded && "rotate-180")} />
                    </button>
                  </div>
                  {expanded && <PartnerSchedule pro={pro} booking={booking} time={time} bookings={bookings} />}
                </li>
              );
            })}
          </ul>
        )}

        {selected && selected.check.soft.length > 0 && (
          <p className="mt-3 flex items-start gap-2 rounded-2xl bg-sun/20 px-4 py-3 text-sm">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-[#7a5500]" /> {selected.pro.name}: {selected.check.soft.join("; ")}. You can still assign — check with the cleaner first.
          </p>
        )}

        {booking.series && laterVisits > 0 && (
          <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-2xl bg-cream-2 px-4 py-3 text-sm">
            <input type="checkbox" checked={alsoFuture} onChange={(e) => setAlsoFuture(e.target.checked)} className="mt-0.5 size-4 accent-[var(--color-brand)]" />
            <span>
              <span className="font-semibold">Make them the regular cleaner for this {seriesLabel(booking).split(" · ")[0].toLowerCase()} booking</span>
              <span className="block text-ink-soft">Also assigns the {laterVisits} later visit(s) they&apos;re free for, and future visits created later. Visits they&apos;re busy for stay in “Needs a cleaner”.</span>
            </span>
          </label>
        )}

        <div className="mt-5 flex flex-wrap gap-2">
          <Button onClick={save} loading={busy} disabled={!proId || !selected || selected.check.hard.length > 0 || (proId === booking.proId && time === booking.time)} icon={<UserCheck className="size-4" />}>
            {booking.proId ? (proId !== booking.proId ? "Replace cleaner" : "Save changes") : "Assign & confirm"}
          </Button>
          {assigned && (
            <LinkButton variant="outline" href={whatsappHref(assigned.phone, jobMessage(assigned.name, booking))} target="_blank" rel="noreferrer" icon={<MessageCircle className="size-4" />}>
              Send job on WhatsApp
            </LinkButton>
          )}
          {booking.proId && (
            <Button variant="ghost" onClick={remove} disabled={busy} icon={<UserMinus className="size-4" />}>
              Remove cleaner
            </Button>
          )}
        </div>
        <p className="mt-2 text-xs text-muted">Cleaners who are busy, have blocked the day or don&apos;t offer this service can&apos;t be selected. Availability is checked again on the server when you save.</p>
      </section>

      <BookingHistory bookingRef={booking.ref} version={version} pros={pros} audience="admin" />
    </div>
  );
}

/** Cleaners have no login for now, so the admin sends them the job */
const jobMessage = (name: string, b: Booking) =>
  [
    `Hi ${name.split(" ")[0]}, you have a Ginnara cleaning job:`,
    `${b.serviceName} (${b.ref})`,
    `${formatDate(b.date, { weekday: "long", day: "numeric", month: "long" })}, ${b.time}–${endTime(b)}`,
    [b.address.unit, b.address.street, b.address.city, b.address.postcode].filter(Boolean).join(", "),
    "Please reply to confirm.",
  ].join("\n");

/** A cleaner's day timeline (with this job placed on it) and their week at a glance */
function PartnerSchedule({ pro, booking, time, bookings }: { pro: Pro; booking: Booking; time: string; bookings: Booking[] }) {
  const jobs = partnerJobs(pro.id, booking.date, bookings, booking.ref);
  const clash = new Set(overlappingJobs(pro.id, booking, time, bookings).map((j) => j.ref));
  const span = DAY_END - DAY_START;
  const pos = (start: number, mins: number) => ({ left: `${(Math.max(0, start - DAY_START) / span) * 100}%`, width: `${(Math.min(mins, DAY_END - start) / span) * 100}%` });
  const start = toMinutes(time);
  const mins = Math.round(booking.options.hours * 60);
  const day = WEEKDAY[fromISODate(booking.date).getDay()];
  const off = pro.availability.length > 0 && !pro.availability.includes(day);
  const blockedDay = pro.blockedDates?.includes(booking.date);

  // Week containing the booking date, Monday first
  const d = fromISODate(booking.date);
  const monday = addDays(d, -((d.getDay() + 6) % 7));
  const week = Array.from({ length: 7 }, (_, i) => {
    const iso = toISODate(addDays(monday, i));
    const list = partnerJobs(pro.id, iso, bookings, booking.ref);
    const hours = list.reduce((n, j) => n + j.options.hours, 0);
    const wd = WEEK[i];
    return { iso, wd, list, hours, works: !pro.availability.length || pro.availability.includes(wd), blocked: pro.blockedDates?.includes(iso) };
  });
  const upcomingBlocked = (pro.blockedDates ?? []).filter((x) => x >= toISODate(new Date())).sort().slice(0, 6);

  return (
    <div className="space-y-4 border-t border-line px-3 pt-3 pb-4">
      <div>
        <p className="mb-1 flex flex-wrap items-center gap-2 text-xs font-bold">
          {formatDate(booking.date, { weekday: "long", day: "numeric", month: "short" })}
          {blockedDay && <span className="rounded-full bg-danger/10 px-2 py-0.5 text-danger">Blocked day</span>}
          {off && <span className="rounded-full bg-sun/30 px-2 py-0.5 text-[#7a5500]">Not a usual work day</span>}
        </p>
        <div className={cn("relative h-16 overflow-hidden rounded-xl bg-cream-2", blockedDay && "bg-danger/10")}>
          {Array.from({ length: (DAY_END - DAY_START) / 60 + 1 }, (_, i) => (
            <span key={i} className="absolute top-0 h-full border-l border-white/70" style={{ left: `${((i * 60) / span) * 100}%` }} />
          ))}
          {jobs.map((j) => {
            const s = toMinutes(j.time);
            const m = Math.round(j.options.hours * 60);
            return (
              <span key={j.ref} title={`${j.time}–${endTime(j)} · ${j.ref}`} className={cn("absolute top-1 h-6 truncate rounded-md px-1 text-[10px] leading-6 font-bold text-white", clash.has(j.ref) ? "bg-danger" : "bg-ink/70")} style={pos(s, m)}>
                {j.time}
              </span>
            );
          })}
          <span className={cn("absolute bottom-1 h-6 truncate rounded-md border-2 border-dashed px-1 text-[10px] leading-5 font-bold", clash.size ? "border-danger bg-danger/10 text-danger" : "border-brand bg-brand/15 text-brand")} style={pos(start, mins)}>
            This job {time}–{endTime({ time, options: booking.options })}
          </span>
        </div>
        <div className="mt-1 flex justify-between text-[10px] text-muted">
          <span>{fromMinutes(DAY_START)}</span>
          <span>{fromMinutes((DAY_START + DAY_END) / 2)}</span>
          <span>{fromMinutes(DAY_END)}</span>
        </div>
        {jobs.length ? (
          <ul className="mt-2 space-y-1 text-xs">
            {jobs.map((j) => (
              <li key={j.ref} className={cn("flex flex-wrap items-center gap-x-2 rounded-lg px-2 py-1", clash.has(j.ref) ? "bg-danger/10 text-danger" : "bg-cream")}>
                <strong>
                  {j.time}–{endTime(j)}
                </strong>
                <span>{j.serviceName}</span>
                <span className="inline-flex items-center gap-0.5 text-ink-soft">
                  <MapPin className="size-3" /> {j.address.postcode}
                </span>
                <span className="text-muted">{j.ref}</span>
                {clash.has(j.ref) && <span className="font-bold">Overlaps (incl. {BUFFER_MINUTES} min travel)</span>}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-xs text-ink-soft">No other jobs that day.</p>
        )}
      </div>

      <div>
        <p className="mb-1 text-xs font-bold">Week of {formatDate(toISODate(monday), { day: "numeric", month: "short" })}</p>
        <div className="grid grid-cols-7 gap-1">
          {week.map((w) => (
            <div
              key={w.iso}
              title={w.list.map((j) => `${j.time}–${endTime(j)} ${j.ref}`).join("\n") || undefined}
              className={cn(
                "rounded-lg px-1 py-1.5 text-center text-[11px]",
                w.iso === booking.date && "ring-2 ring-brand",
                w.blocked ? "bg-danger/10 text-danger" : !w.works ? "bg-cream-2 text-muted" : w.list.length ? "bg-ink/10" : "bg-success/10 text-success",
              )}
            >
              <span className="block font-bold">{w.wd}</span>
              <span className="block">{fromISODate(w.iso).getDate()}</span>
              <span className="block font-semibold">{w.blocked ? "Blocked" : !w.works ? "Off" : w.list.length ? `${w.list.length} · ${w.hours}h` : "Free"}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="grid gap-2 text-xs sm:grid-cols-2">
        <p>
          <span className="font-bold">Work days: </span>
          {pro.availability.length ? WEEK.filter((w) => pro.availability.includes(w)).join(", ") : "Any day"}
        </p>
        <p>
          <span className="font-bold">Blocked dates: </span>
          {upcomingBlocked.length ? upcomingBlocked.map((x) => formatDate(x, { day: "numeric", month: "short" })).join(", ") : "None"}
        </p>
      </div>
    </div>
  );
}
