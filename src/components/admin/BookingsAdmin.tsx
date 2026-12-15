"use client";

import { AlertTriangle, CalendarDays, ChevronLeft, ChevronRight, Download, List, Plus } from "lucide-react";
import { useMemo, useState } from "react";
import type { Booking, BookingStatus } from "@/types";
import { Button } from "@/components/common/Button";
import { ConfirmDialog, Modal } from "@/components/common/Modal";
import { useToast } from "@/components/common/Toast";
import { Badge, PillTabs, StatusBadge } from "@/components/common/ui";
import { BookingDetails } from "@/components/booking/BookingDetails";
import { DataTable } from "@/components/dashboard/DataTable";
import { Panel } from "@/components/dashboard/DashboardShell";
import { useStore } from "@/hooks/useStore";
import { downloadCsv, logActivity, PAYMENT_LABEL, paymentStatusOf } from "@/lib/admin";
import { patch } from "@/lib/storage";
import { cn, formatDate, gbp2, toISODate } from "@/lib/utils";
import { STATUS_COLORS } from "./Dashboard";
import { AssignPartner } from "./AssignPartner";
import { BookingPayment } from "./BookingPayment";
import { AdminCancelModal } from "./CancellationsAdmin";
import { MoveBooking } from "./MoveBooking";
import { ChangeHours } from "@/components/booking/ChangeHours";
import { NewBooking } from "./NewBooking";
import { endTime, isUrgent, needsPartner, rescheduledNeedsPartner } from "@/lib/assign";
import { isUpcoming, POLICY } from "@/lib/policy";
import { seriesLabel } from "@/lib/series";

const STATUSES: BookingStatus[] = ["pending", "confirmed", "completed", "cancelled"];

function setStatus(b: Booking, status: BookingStatus) {
  patch("bookings", (x) => x.ref === b.ref, { status });
  logActivity("Bookings", `Changed status to ${status}`, b.ref);
}

function PartnerCell({ b, onOpen }: { b: Booking; onOpen: () => void }) {
  const pros = useStore("pros");
  const pro = pros.find((p) => p.id === b.proId);
  if (pro) return <span className="text-sm font-semibold">{pro.name}</span>;
  if (!needsPartner(b)) return <span className="text-xs text-muted">—</span>;
  return (
    <button onClick={onOpen} className={cn("rounded-full px-3 py-1.5 text-xs font-bold", isUrgent(b) ? "bg-danger text-white" : "bg-sun/40 text-ink hover:bg-sun/60")}>
      {isUrgent(b) ? "Urgent · Assign" : "Assign cleaner"}
    </button>
  );
}

function StatusSelect({ b }: { b: Booking }) {
  const { success } = useToast();
  const [next, setNext] = useState<BookingStatus | null>(null);
  // Cancelled bookings may have a refund, so they can't be reopened from a list
  if (b.status === "cancelled") return <StatusBadge status={b.status} />;
  return (
    <>
      <select aria-label={`Status for ${b.ref}`} value={b.status} onChange={(e) => setNext(e.target.value as BookingStatus)} className="h-9 rounded-full border border-line bg-white px-3 text-xs font-semibold capitalize">
        {STATUSES.filter((s) => s === b.status || (s !== "cancelled" && (b.proId || s === "pending"))).map((s) => (
          <option key={s} value={s}>
            {s}
          </option>
        ))}
      </select>
      <ConfirmDialog
        open={!!next}
        onClose={() => setNext(null)}
        tone="primary"
        title={`Change status to ${next ?? ""}?`}
        description={`${b.ref} · ${b.customer.name} is ${b.status} now.`}
        confirmLabel="Change status"
        onConfirm={() => {
          if (!next) return;
          setStatus(b, next);
          success("Booking updated", `${b.ref} → ${next}`);
        }}
      />
    </>
  );
}

/* ---------------- Month calendar ---------------- */
function BookingCalendar({ bookings, onOpen }: { bookings: Booking[]; onOpen: (b: Booking) => void }) {
  const [cursor, setCursor] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const today = toISODate(new Date());
  const cells = useMemo(() => {
    const offset = (cursor.getDay() + 6) % 7;
    const start = new Date(cursor.getFullYear(), cursor.getMonth(), 1 - offset);
    const days = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0).getDate();
    const total = Math.ceil((offset + days) / 7) * 7;
    return Array.from({ length: total }, (_, i) => {
      const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      return { iso: toISODate(d), inMonth: d.getMonth() === cursor.getMonth() };
    });
  }, [cursor]);
  const byDay = useMemo(() => {
    const m = new Map<string, Booking[]>();
    bookings.forEach((b) =>
      m.set(
        b.date,
        [...(m.get(b.date) ?? []), b].sort((x, y) => x.time.localeCompare(y.time)),
      ),
    );
    return m;
  }, [bookings]);

  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <button aria-label="Previous month" onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1))} className="grid size-10 place-items-center rounded-full hover:bg-cream">
          <ChevronLeft className="size-5" />
        </button>
        <div className="text-center">
          <p className="font-display text-xl font-extrabold">{cursor.toLocaleDateString("en-GB", { month: "long", year: "numeric" })}</p>
          <button className="text-xs font-semibold text-brand hover:underline" onClick={() => setCursor(new Date(new Date().getFullYear(), new Date().getMonth(), 1))}>
            Today
          </button>
        </div>
        <button aria-label="Next month" onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1))} className="grid size-10 place-items-center rounded-full hover:bg-cream">
          <ChevronRight className="size-5" />
        </button>
      </div>
      <div className="overflow-x-auto">
        <div className="grid min-w-[720px] grid-cols-7 overflow-hidden rounded-2xl border border-line">
          {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
            <div key={d} className="border-b border-line bg-cream-2 py-2 text-center text-xs font-bold text-muted uppercase">
              {d}
            </div>
          ))}
          {cells.map(({ iso, inMonth }) => {
            const items = byDay.get(iso) ?? [];
            return (
              <div key={iso} className={cn("min-h-28 border-r border-b border-line p-1.5 [&:nth-child(7n)]:border-r-0", !inMonth && "bg-cream-2/60")}>
                <p className={cn("mb-1 text-right text-xs font-semibold", iso === today ? "text-brand" : inMonth ? "text-ink" : "text-muted/60")}>{Number(iso.slice(8))}</p>
                <div className="space-y-1">
                  {items.slice(0, 3).map((b) => (
                    <button key={b.ref} onClick={() => onOpen(b)} className="block w-full truncate rounded-md px-1.5 py-1 text-left text-[11px] font-semibold text-white hover:brightness-110" style={{ background: STATUS_COLORS[b.status] }} title={`${b.time} ${b.serviceName} — ${b.customer.name}`}>
                      {b.time} {b.serviceName.replace(" Cleaning", "")}
                    </button>
                  ))}
                  {items.length > 3 && <p className="px-1 text-[11px] font-semibold text-muted">+{items.length - 3} more</p>}
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-4 text-xs text-ink-soft">
        {STATUSES.map((s) => (
          <span key={s} className="flex items-center gap-1.5 capitalize">
            <span className="size-3 rounded" style={{ background: STATUS_COLORS[s] }} /> {s}
          </span>
        ))}
      </div>
    </div>
  );
}

/* ---------------- Section ---------------- */
export type BookingFocus = { ref?: string; filter?: "waiting"; create?: boolean };

/** `focus`: what to open first when coming from the dashboard */
export function BookingsAdmin({ focus }: { focus?: BookingFocus }) {
  const bookings = useStore("bookings");
  const services = useStore("services");
  const { success } = useToast();
  const [view, setView] = useState<"list" | "calendar">("list");
  const [filter, setFilter] = useState<"waiting" | "rescheduled" | "upcoming" | "all" | BookingStatus>(focus?.filter ?? "all");
  const [service, setService] = useState("all");
  const [viewingRef, setViewingRef] = useState<string | null>(focus?.ref ?? null);
  const [creating, setCreating] = useState(!!focus?.create);
  const [moving, setMoving] = useState<Booking | null>(null);
  const [resizing, setResizing] = useState<Booking | null>(null);
  const [cancelTarget, setCancelTarget] = useState<Booking | null>(null);

  const rows = bookings
    .filter((b) => (service === "all" || b.serviceId === service) && (filter === "all" || (filter === "waiting" ? needsPartner(b) : filter === "rescheduled" ? rescheduledNeedsPartner(b) : filter === "upcoming" ? isUpcoming(b) : b.status === filter)))
    .sort((a, b) => (filter === "waiting" || filter === "rescheduled" || filter === "upcoming" ? `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`) : b.createdAt.localeCompare(a.createdAt)));
  const waiting = bookings.filter(needsPartner);
  const rescheduled = bookings.filter(rescheduledNeedsPartner);
  const urgent = waiting.filter(isUrgent);
  const viewing = bookings.find((b) => b.ref === viewingRef) ?? null;

  const exportCsv = () => {
    downloadCsv(`ginnara-bookings-${toISODate(new Date())}.csv`, [
      ["Reference", "Service", "Date", "Time", "Hours", "Customer", "Email", "Phone", "Postcode", "Status", "Payment", "Total (£)"],
      ...rows.map((b) => [b.ref, b.serviceName, b.date, b.time, b.options.hours, b.customer.name, b.customer.email, b.customer.phone, b.address.postcode, b.status, PAYMENT_LABEL[paymentStatusOf(b)], b.pricing.total.toFixed(2)]),
    ]);
    logActivity("Bookings", `Exported ${rows.length} bookings to CSV`);
    success("CSV downloaded", `${rows.length} bookings`);
  };

  return (
    <Panel>
      {urgent.length > 0 && (
        <button onClick={() => setFilter("waiting")} className="mb-5 flex w-full items-center gap-3 rounded-2xl bg-danger/10 px-4 py-3 text-left text-sm font-semibold text-danger">
          <AlertTriangle className="size-5 shrink-0" />
          {urgent.length} booking{urgent.length > 1 ? "s start" : " starts"} within {POLICY.confirmWithinHours} hours with no cleaner assigned — assign now.
        </button>
      )}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <PillTabs
          value={filter}
          onChange={setFilter}
          tabs={[
            { value: "waiting" as const, label: "Needs a cleaner", count: waiting.length },
            { value: "rescheduled" as const, label: "Rescheduled", count: rescheduled.length },
            { value: "upcoming" as const, label: "Upcoming", count: bookings.filter(isUpcoming).length },
            ...(["all", ...STATUSES] as const).map((s) => ({ value: s, label: s[0].toUpperCase() + s.slice(1), count: s === "all" ? bookings.length : bookings.filter((b) => b.status === s).length })),
          ]}
        />
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="Filter by service" value={service} onChange={(e) => setService(e.target.value)} className="h-10 rounded-full border border-line bg-white px-3 text-sm font-semibold">
            <option value="all">All services</option>
            {services.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <div className="flex rounded-full bg-cream p-1">
            <button aria-pressed={view === "list"} onClick={() => setView("list")} className={cn("flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-semibold", view === "list" && "bg-white shadow-soft")}>
              <List className="size-4" /> List
            </button>
            <button aria-pressed={view === "calendar"} onClick={() => setView("calendar")} className={cn("flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-semibold", view === "calendar" && "bg-white shadow-soft")}>
              <CalendarDays className="size-4" /> Calendar
            </button>
          </div>
        </div>
      </div>

      {view === "calendar" ? (
        <BookingCalendar bookings={rows} onOpen={(b) => setViewingRef(b.ref)} />
      ) : (
        <DataTable
          rows={rows}
          rowKey={(b) => b.ref}
          pageSize={10}
          searchText={(b) => `${b.ref} ${b.customer.name} ${b.customer.email} ${b.serviceName} ${b.address.postcode}`}
          searchPlaceholder="Search ref, customer, postcode"
          toolbar={
            <>
              <Button size="sm" variant="soft" icon={<Download className="size-4" />} onClick={exportCsv}>
                Export CSV
              </Button>
              <Button size="sm" icon={<Plus className="size-4" />} onClick={() => setCreating(true)}>
                New booking
              </Button>
            </>
          }
          columns={[
            {
              key: "ref",
              header: "Booking",
              sortValue: (b) => b.createdAt,
              render: (b) => (
                <span>
                  <span className="flex items-center gap-1.5 font-semibold">
                    {b.ref}
                    {b.rescheduledAt && (
                      <span title={b.rescheduledFrom ? `Moved from ${b.rescheduledFrom.date} ${b.rescheduledFrom.time}` : undefined} className="rounded-full bg-sun/40 px-1.5 py-0.5 text-[10px] font-bold">
                        Rescheduled
                      </span>
                    )}
                  </span>
                  <span className="text-xs text-muted">{b.serviceName}</span>
                  {b.series && <span className="block text-[11px] font-bold text-brand">{seriesLabel(b)}</span>}
                </span>
              ),
            },
            {
              key: "customer",
              header: "Customer",
              sortValue: (b) => b.customer.name,
              render: (b) => (
                <span>
                  {b.customer.name}
                  <br />
                  <span className="text-xs text-muted">
                    {b.address.street ? `${b.address.street}, ` : ""}
                    {b.address.postcode}
                  </span>
                </span>
              ),
            },
            {
              key: "date",
              header: "Date",
              sortValue: (b) => b.date + b.time,
              render: (b) => (
                <span>
                  {formatDate(b.date, { day: "numeric", month: "short" })}
                  <br />
                  <span className="text-xs text-muted">
                    {b.time}–{endTime(b)} · {b.options.hours}h
                  </span>
                </span>
              ),
            },
            {
              key: "total",
              header: "Total",
              sortValue: (b) => b.pricing.total,
              render: (b) => (
                <span>
                  <span className="font-semibold">{gbp2(b.pricing.total)}</span>
                  <br />
                  <span className="text-xs text-muted">{PAYMENT_LABEL[paymentStatusOf(b)]}</span>
                </span>
              ),
            },
            { key: "pro", header: "Cleaner", render: (b) => <PartnerCell b={b} onOpen={() => setViewingRef(b.ref)} /> },
            { key: "status", header: "Status", render: (b) => <StatusSelect b={b} /> },
            {
              key: "view",
              header: "",
              className: "text-right",
              render: (b) => (
                <Button size="sm" variant="soft" onClick={() => setViewingRef(b.ref)}>
                  Open
                </Button>
              ),
            },
          ]}
        />
      )}

      <Modal
        open={!!viewing}
        onClose={() => setViewingRef(null)}
        title={viewing ? `Booking ${viewing.ref}` : ""}
        size="lg"
        footer={
          viewing &&
          viewing.status !== "cancelled" && (
            <>
              <Button variant="ghost" className="text-danger" onClick={() => setCancelTarget(viewing)}>
                {isUpcoming(viewing) ? "Cancel booking" : "Cancel and refund"}
              </Button>
              {(viewing.status === "pending" || viewing.status === "confirmed") && <><Button variant="outline" onClick={() => setResizing(viewing)}>Change hours</Button><Button onClick={() => setMoving(viewing)}>Change date or time</Button></>}
            </>
          )
        }
      >
        {viewing && (
          <div className="space-y-5">
            <AssignPartner booking={viewing} />
            <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-cream-2 p-4 text-sm">
              <span className="font-semibold">Status</span> <StatusSelect b={viewing} />
              <Badge tone={paymentStatusOf(viewing) === "refunded" || paymentStatusOf(viewing) === "partially_refunded" ? "danger" : paymentStatusOf(viewing) === "paid" ? "success" : paymentStatusOf(viewing) === "failed" ? "danger" : "neutral"}>Payment: {PAYMENT_LABEL[paymentStatusOf(viewing)]}</Badge>
            </div>
            <BookingPayment booking={viewing} />
            <BookingDetails booking={viewing} />
          </div>
        )}
      </Modal>

      {creating && (
        <NewBooking
          onClose={() => setCreating(false)}
          onCreated={(b) => {
            setCreating(false);
            setViewingRef(b.ref);
          }}
        />
      )}
      {moving && <MoveBooking booking={moving} onClose={() => setMoving(null)} />}
      {resizing && <ChangeHours admin booking={resizing} onClose={() => setResizing(null)} />}
      {cancelTarget && <AdminCancelModal booking={cancelTarget} onClose={() => setCancelTarget(null)} />}
    </Panel>
  );
}
