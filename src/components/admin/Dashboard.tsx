"use client";

import { AlertTriangle, CalendarDays, CalendarPlus, CheckCircle2, ChevronRight, Inbox, PoundSterling, RotateCcw, Star, UserCheck, UserCog, Users } from "lucide-react";
import type { AdminRole, Booking } from "@/types";
import { Button } from "@/components/common/Button";
import { StatusBadge } from "@/components/common/ui";
import { BarChart } from "@/components/dashboard/Charts";
import { Panel, StatCard } from "@/components/dashboard/DashboardShell";
import { useStore } from "@/hooks/useStore";
import { canAccess, type AdminSection } from "@/lib/admin";
import { isUrgent, needsPartner } from "@/lib/assign";
import { isUpcoming, POLICY } from "@/lib/policy";
import { cn, formatDate, gbp, toISODate } from "@/lib/utils";
import type { BookingFocus } from "./BookingsAdmin";

export const STATUS_COLORS = { pending: "#e8a700", confirmed: "#3a8fd0", completed: "#1f9d61", cancelled: "#d93a3a" } as const;

const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;

/** First screen: what needs doing now, then today's cleans, then the numbers */
export function Dashboard({ go, role }: { go: (t: AdminSection, focus?: BookingFocus) => void; role: AdminRole }) {
  const bookings = useStore("bookings");
  const customers = useStore("customers");
  const pros = useStore("pros");
  const contacts = useStore("contacts");
  const reviews = useStore("reviews");
  const today = toISODate(new Date());

  const live = bookings.filter((b) => b.status !== "cancelled");
  const revenueOf = (month: string) => Math.round(live.filter((b) => b.date.startsWith(month)).reduce((s, b) => s + b.pricing.total, 0));
  const byStart = (a: Booking, b: Booking) => (a.date + a.time).localeCompare(b.date + b.time);
  const todays = live.filter((b) => b.date === today).sort(byStart);
  const next = live
    .filter((b) => b.date > today && isUpcoming(b))
    .sort(byStart)
    .slice(0, 5);
  const latest = [...bookings].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 5);

  const waiting = bookings.filter(needsPartner);
  const urgent = waiting.filter(isUrgent).length;
  const enquiries = contacts.filter((c) => c.status === "new" && c.type !== "newsletter").length;
  const refunds = bookings.filter((b) => b.refund?.status === "pending" || b.refund?.status === "failed").length;
  const applications = pros.filter((p) => p.status === "pending").length;
  const unpublished = reviews.filter((r) => !r.published).length;

  const todo: { n: number; text: string; hint?: string; icon: typeof Users; section: AdminSection; focus?: BookingFocus }[] = [
    { n: waiting.length, text: many(waiting.length, "booking needs a cleaner", "bookings need a cleaner"), hint: urgent ? `${many(urgent, "starts", "start")} within ${POLICY.confirmWithinHours} hours` : undefined, icon: urgent ? AlertTriangle : UserCheck, section: "bookings", focus: { filter: "waiting" } },
    { n: enquiries, text: many(enquiries, "new enquiry to answer", "new enquiries to answer"), icon: Inbox, section: "enquiries" },
    { n: refunds, text: many(refunds, "refund to pay", "refunds to pay"), icon: RotateCcw, section: "cancellations" },
    { n: applications, text: many(applications, "cleaner application to review", "cleaner applications to review"), icon: UserCog, section: "pros" },
    { n: unpublished, text: many(unpublished, "review to approve", "reviews to approve"), icon: Star, section: "reviews" },
  ];
  const open = todo.filter((t) => t.n > 0 && canAccess(role, t.section));

  const months = Array.from({ length: 6 }, (_, i) => {
    const d = new Date();
    d.setMonth(d.getMonth() - (5 - i), 1);
    return { label: d.toLocaleDateString("en-GB", { month: "short" }), value: revenueOf(toISODate(d).slice(0, 7)) };
  });

  const list = (rows: Booking[], showDate: boolean) => (
    <ul className="-mx-2 divide-y divide-line">
      {rows.map((b) => (
        <li key={b.ref}>
          <button onClick={() => go("bookings", { ref: b.ref })} className="flex w-full items-center gap-3 rounded-xl px-2 py-3 text-left text-sm hover:bg-cream-2">
            <span className="w-14 shrink-0 font-semibold">
              {showDate && <span className="block text-xs font-normal text-muted">{formatDate(b.date, { day: "numeric", month: "short" })}</span>}
              {b.time}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold">{b.customer.name}</span>
              <span className="block truncate text-muted">
                {b.serviceName} · {b.address.postcode}
              </span>
            </span>
            <StatusBadge status={b.status} />
          </button>
        </li>
      ))}
    </ul>
  );

  return (
    <div className="space-y-6">
      <div className="grid gap-6 xl:grid-cols-2">
        <Panel
          title="To do"
          action={
            <Button size="sm" icon={<CalendarPlus className="size-4" />} onClick={() => go("bookings", { create: true })}>
              New booking
            </Button>
          }
        >
          {open.length === 0 ? (
            <p className="flex items-center gap-2 text-sm text-ink-soft">
              <CheckCircle2 className="size-5 text-success" /> All done. Nothing is waiting for you.
            </p>
          ) : (
            <ul className="space-y-2">
              {open.map((t) => (
                <li key={t.section}>
                  <button onClick={() => go(t.section, t.focus)} className={cn("flex w-full items-center gap-3 rounded-2xl px-4 py-3 text-left text-sm font-semibold", t.hint ? "bg-danger/10 text-danger hover:bg-danger/15" : "bg-cream-2 hover:bg-cream")}>
                    <t.icon className={cn("size-5 shrink-0", !t.hint && "text-brand")} />
                    <span className="flex-1">
                      {t.text}
                      {t.hint && <span className="block text-xs font-medium">{t.hint}</span>}
                    </span>
                    <ChevronRight className="size-4 shrink-0 opacity-60" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title={todays.length ? `Today's cleans (${todays.length})` : "Next cleans"}>
          {!todays.length && <p className="mb-2 text-sm text-ink-soft">{next.length ? "No cleans today." : "Nothing is booked yet."}</p>}
          {todays.length ? list(todays, false) : list(next, true)}
        </Panel>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <StatCard label="Revenue this month" value={gbp(revenueOf(today.slice(0, 7)))} icon={PoundSterling} tone="mint" />
        <StatCard label="Bookings" value={bookings.length} icon={CalendarDays} />
        <StatCard label="Customers" value={customers.length} icon={Users} tone="sky" />
        <StatCard label="Cleaners" value={pros.filter((p) => p.status === "approved").length} icon={UserCog} tone="sun" />
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <Panel
          title="Latest bookings"
          action={
            <Button size="sm" variant="soft" onClick={() => go("bookings")}>
              All bookings
            </Button>
          }
        >
          {latest.length ? list(latest, true) : <p className="text-sm text-ink-soft">No bookings yet.</p>}
        </Panel>
        <Panel
          title="Revenue, last 6 months"
          action={
            canAccess(role, "reports") && (
              <Button size="sm" variant="soft" onClick={() => go("reports")}>
                Full report
              </Button>
            )
          }
        >
          <BarChart data={months} format={(n) => `£${n.toLocaleString()}`} height={230} color="#2e5ea8" />
          <p className="mt-2 text-xs text-muted">All bookings except cancelled ones.</p>
        </Panel>
      </div>
    </div>
  );
}
