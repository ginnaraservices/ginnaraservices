"use client";

import { AlertTriangle, CalendarX, CheckCircle2, Hourglass, RotateCcw, XCircle } from "lucide-react";
import { useEffect, useState } from "react";
import type { Booking, CancellationType, RefundRecord } from "@/types";
import type { Preview } from "@/lib/cancellation-server";
import { Button } from "@/components/common/Button";
import { Input, Textarea } from "@/components/common/Field";
import { Modal } from "@/components/common/Modal";
import { useToast } from "@/components/common/Toast";
import { Badge, DemoNote, PillTabs, Spinner } from "@/components/common/ui";
import { DataTable } from "@/components/dashboard/DataTable";
import { Panel, StatCard } from "@/components/dashboard/DashboardShell";
import { useStore } from "@/hooks/useStore";
import { adminCancelBookingAction, adminCancelPreviewAction, adminRefundsAction, adminSetRefundAction } from "@/lib/actions/admin";
import { PAYMENT_LABEL, paymentStatusOf } from "@/lib/admin";
import { isUpcoming, POLICY_LINES } from "@/lib/policy";
import { seriesLabel } from "@/lib/series";
import { upsertLocal } from "@/lib/storage";
import { stripeKey } from "@/lib/stripe-client";
import { cn, formatDate, formatDateTime, gbp2, toISODate } from "@/lib/utils";

const pence = (p: number) => gbp2(p / 100);
const TYPE_LABEL: Record<CancellationType, string> = { one_off: "One-off", single_visit: "One visit of a plan", plan: "Whole plan" };
const REFUND_LABEL: Record<string, string> = { not_applicable: "No refund", pending: "Refund pending", processing: "Processing", completed: "Refunded", failed: "Refund failed" };
const REFUND_TONE: Record<string, "success" | "warning" | "danger" | "neutral"> = { not_applicable: "neutral", pending: "warning", processing: "warning", completed: "success", failed: "danger" };

type RefundFilter = "all" | "pending" | "completed" | "failed" | "full" | "partial" | "none";

/** Admin → Cancellations & refunds: every cancelled booking with its refund, filters and safe refund settling */
export function CancellationsAdmin() {
  const bookings = useStore("bookings");
  const pros = useStore("pros");
  const [refunds, setRefunds] = useState<RefundRecord[] | null>(null);
  const [type, setType] = useState<"all" | CancellationType>("all");
  const [refund, setRefund] = useState<RefundFilter>("all");
  const [when, setWhen] = useState<"all" | "today" | "range">("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [settling, setSettling] = useState<{ b: Booking; r: RefundRecord } | null>(null);

  const cancelled = bookings.filter((b) => b.status === "cancelled");
  const version = cancelled.map((b) => `${b.ref}${b.refund?.status ?? ""}`).join("|");
  useEffect(() => {
    let live = true;
    adminRefundsAction().then((r) => live && setRefunds(r));
    return () => {
      live = false;
    };
  }, [version]);

  const recordOf = (b: Booking) => refunds?.find((r) => r.bookingRef === b.ref);
  const refundStatus = (b: Booking) => recordOf(b)?.status ?? b.refund?.status ?? "not_applicable";
  const pct = (b: Booking) => b.refund?.pct ?? b.refundPct ?? 0;
  const day = (b: Booking) => (b.cancellation?.at ?? b.cancelledAt ?? "").slice(0, 10);
  const today = toISODate(new Date());

  const rows = cancelled
    .filter((b) => type === "all" || b.cancellation?.type === type)
    .filter((b) => {
      const s = refundStatus(b);
      if (refund === "all") return true;
      if (refund === "full") return pct(b) === 100 && (b.refund?.amountPence ?? 0) > 0;
      if (refund === "partial") return pct(b) > 0 && pct(b) < 100;
      if (refund === "none") return s === "not_applicable";
      return s === refund;
    })
    .filter((b) => (when === "today" ? day(b) === today : when === "range" ? (!from || day(b) >= from) && (!to || day(b) <= to) : true))
    .sort((a, b) => (b.cancellation?.at ?? b.cancelledAt ?? "").localeCompare(a.cancellation?.at ?? a.cancelledAt ?? ""));

  const pending = (refunds ?? []).filter((r) => r.status === "pending" || r.status === "processing");
  const failed = (refunds ?? []).filter((r) => r.status === "failed");
  const fees = cancelled.reduce((t, b) => t + (b.refund?.feePence ?? Math.round((b.cancellationFee ?? 0) * 100)), 0);

  return (
    <div className="space-y-6">
      {stripeKey() ? (
        <DemoNote>Refunds for card bookings go back to the customer&apos;s card through Stripe automatically. If Stripe can&apos;t do one it shows as Failed here — press Retry. Older bookings from before Stripe are still refunded by hand.</DemoNote>
      ) : (
        <DemoNote>Stripe isn&apos;t connected yet, so refunds are paid back manually: refund the customer, then mark the refund as completed here with the payment reference. Nothing is ever shown as refunded until you do.</DemoNote>
      )}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <StatCard label="Cancellations" value={cancelled.length} icon={CalendarX} hint={`${cancelled.filter((b) => day(b) === today).length} today`} />
        <StatCard label="Refunds pending" value={pending.length} icon={Hourglass} tone="sun" hint={pence(pending.reduce((t, r) => t + r.amountPence, 0))} />
        <StatCard label="Refunds failed" value={failed.length} icon={AlertTriangle} tone="blush" hint={failed.length ? "Needs attention" : "All good"} />
        <StatCard label="Cancellation fees kept" value={pence(fees)} icon={CheckCircle2} tone="mint" />
      </div>

      {failed.length > 0 && (
        <button onClick={() => setRefund("failed")} className="flex w-full items-center gap-3 rounded-2xl bg-danger/10 px-4 py-3 text-left text-sm font-semibold text-danger">
          <AlertTriangle className="size-5 shrink-0" /> {failed.length} refund{failed.length > 1 ? "s have" : " has"} failed — review and retry.
        </button>
      )}

      <Panel>
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <PillTabs
            value={refund}
            onChange={setRefund}
            tabs={(["all", "pending", "failed", "completed", "full", "partial", "none"] as const).map((v) => ({
              value: v,
              label: { all: "All", pending: "Refund pending", failed: "Refund failed", completed: "Refund completed", full: "Full refunds", partial: "Partial refunds", none: "No refund" }[v],
            }))}
          />
        </div>
        <div className="mb-4 flex flex-wrap items-end gap-3">
          <select aria-label="Cancellation type" value={type} onChange={(e) => setType(e.target.value as typeof type)} className="h-10 rounded-full border border-line bg-white px-3 text-sm font-semibold">
            <option value="all">All types</option>
            <option value="one_off">One-off bookings</option>
            <option value="single_visit">Single visits of a plan</option>
            <option value="plan">Whole plan cancellations</option>
          </select>
          <select aria-label="When" value={when} onChange={(e) => setWhen(e.target.value as typeof when)} className="h-10 rounded-full border border-line bg-white px-3 text-sm font-semibold">
            <option value="all">Any date</option>
            <option value="today">Cancelled today</option>
            <option value="range">Date range…</option>
          </select>
          {when === "range" && (
            <>
              <Input label="From" name="cx-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} wrapClassName="w-40" />
              <Input label="To" name="cx-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} wrapClassName="w-40" />
            </>
          )}
        </div>
        <DataTable
          rows={rows}
          rowKey={(b) => b.ref}
          pageSize={12}
          searchText={(b) => `${b.ref} ${b.customer.name} ${b.customer.email} ${b.series?.id ?? ""} ${b.serviceName}`}
          searchPlaceholder="Search booking, customer, plan"
          columns={[
            {
              key: "ref",
              header: "Booking",
              render: (b) => (
                <span>
                  <span className="block font-semibold">{b.ref}</span>
                  <span className="text-xs text-muted">{b.serviceName}</span>
                  {b.series && <span className="block text-[11px] font-bold text-brand">{seriesLabel(b)}</span>}
                </span>
              ),
            },
            { key: "customer", header: "Customer", sortValue: (b) => b.customer.name, render: (b) => <span>{b.customer.name}<br /><span className="text-xs text-muted">{b.customer.email}</span></span> },
            { key: "when", header: "Scheduled", sortValue: (b) => b.date + b.time, render: (b) => <span>{formatDate(b.date, { day: "numeric", month: "short" })}<br /><span className="text-xs text-muted">{b.time}</span></span> },
            {
              key: "cancelled",
              header: "Cancelled",
              sortValue: (b) => b.cancellation?.at ?? b.cancelledAt ?? "",
              render: (b) => (
                <span className="text-xs">
                  <span className="block font-semibold text-ink">{b.cancellation?.at || b.cancelledAt ? formatDateTime(b.cancellation?.at ?? b.cancelledAt!) : "—"}</span>
                  {b.cancellation ? `${b.cancellation.by === "admin" ? `Admin${b.cancellation.byName ? ` (${b.cancellation.byName})` : ""}` : b.cancellation.by === "customer" ? "Customer" : "System"} · ${TYPE_LABEL[b.cancellation.type]}` : "—"}
                  {b.cancellation?.reason && <span className="block text-muted italic">“{b.cancellation.reason}”</span>}
                </span>
              ),
            },
            {
              key: "money",
              header: "Amount / refund / fee",
              render: (b) => (
                <span className="text-xs">
                  <span className="block font-semibold text-ink">{gbp2(b.pricing.total)}</span>
                  {pct(b)}% · refund {pence(b.refund?.amountPence ?? Math.round((b.refundAmount ?? 0) * 100))} · fee {pence(b.refund?.feePence ?? Math.round((b.cancellationFee ?? 0) * 100))}
                </span>
              ),
            },
            { key: "payment", header: "Payment", render: (b) => <Badge tone={paymentStatusOf(b) === "failed" ? "danger" : "neutral"}>{PAYMENT_LABEL[paymentStatusOf(b)]}</Badge> },
            {
              key: "refund",
              header: "Refund",
              render: (b) => {
                const r = recordOf(b);
                const s = refundStatus(b);
                return (
                  <span className="text-xs">
                    <Badge tone={REFUND_TONE[s]}>{REFUND_LABEL[s]}</Badge>
                    {r?.providerRefundId && <span className="mt-1 block text-muted">Ref {r.providerRefundId}</span>}
                    {r?.failureReason && <span className="mt-1 block text-danger">{r.failureReason}</span>}
                  </span>
                );
              },
            },
            { key: "pro", header: "Cleaner", render: (b) => <span className="text-xs">{pros.find((p) => p.id === b.cancellation?.prevProId)?.name ?? "—"}</span> },
            {
              key: "act",
              header: "",
              className: "text-right",
              render: (b) => {
                const r = recordOf(b);
                if (!r || r.status === "completed") return null;
                return (
                  <Button size="sm" variant={r.status === "failed" ? "danger" : "soft"} onClick={() => setSettling({ b, r })}>
                    {r.status === "failed" ? "Review" : "Settle"}
                  </Button>
                );
              },
            },
          ]}
        />
      </Panel>
      {settling && <RefundModal booking={settling.b} record={settling.r} onClose={() => setSettling(null)} onDone={(r) => setRefunds((list) => (list ?? []).map((x) => (x.id === r.id ? r : x)))} />}
    </div>
  );
}

/** Settle one refund: completed (with reference), failed (with reason) or retry a failed one. Completed can't be undone. */
function RefundModal({ booking, record, onClose, onDone }: { booking: Booking; record: RefundRecord; onClose: () => void; onDone: (r: RefundRecord) => void }) {
  const { success, error } = useToast();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<"" | "completed" | "failed" | "pending">("");
  const run = async (status: "completed" | "failed" | "pending") => {
    setBusy(status);
    const res = await adminSetRefundAction(record.id, status, note);
    setBusy("");
    if (!res.ok) return error("Couldn't update the refund", res.error);
    if (res.booking) upsertLocal("bookings", res.booking);
    onDone(res.refund);
    if (status === "pending" && res.refund.provider === "stripe") {
      if (res.refund.status === "failed") error("Stripe couldn't refund it again", res.refund.failureReason ?? "");
      else success(res.refund.status === "completed" ? "Refunded through Stripe" : "Refund sent to Stripe", `${pence(record.amountPence)} · ${booking.ref}`);
    } else success(status === "completed" ? "Refund marked as completed" : status === "failed" ? "Refund marked as failed" : "Refund set to retry", `${pence(record.amountPence)} · ${booking.ref}`);
    onClose();
  };
  const failed = record.status === "failed";
  const viaStripe = record.provider === "stripe";
  return (
    <Modal open onClose={onClose} title={`Refund ${pence(record.amountPence)} · ${booking.ref}`} description={`${booking.customer.name} · ${booking.customer.email}`}>
      <dl className="mb-4 space-y-1 rounded-2xl bg-cream-2 p-4 text-sm">
        {[
          ["Original payment", pence(record.originalPence)],
          ["Refund", `${record.refundPct}% · ${pence(record.amountPence)}`],
          ["Cancellation fee", pence(record.feePence)],
          ["Notice given", `${Math.floor(record.hoursBefore ?? 0)} hours before`],
          ["Policy", record.policy ?? "—"],
          ["Status", `${REFUND_LABEL[record.status]}${record.attempts > 1 ? ` (attempt ${record.attempts})` : ""}`],
          ["Started", formatDateTime(record.initiatedAt)],
          ...(record.failureReason ? [["Failure", record.failureReason]] : []),
        ].map(([k, v]) => (
          <div key={k} className="flex justify-between gap-4">
            <dt className="text-ink-soft">{k}</dt>
            <dd className="text-right font-semibold">{v}</dd>
          </div>
        ))}
      </dl>
      {failed ? (
        <>
          <p className="mb-3 text-sm text-ink-soft">{viaStripe ? "Stripe couldn't refund this to the card. Retry sends it to Stripe again — or mark it completed if you've already paid it back another way." : "This refund failed. Fix the problem (e.g. ask the customer for new bank details), then retry it — or mark it completed if you've already paid it back another way."}</p>
          <Input label="Payment reference (only if already refunded)" name="rf-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. bank transfer ref" />
          <div className="mt-4 flex flex-wrap gap-2">
            <Button icon={<RotateCcw className="size-4" />} loading={busy === "pending"} disabled={!!busy} onClick={() => run("pending")}>
              Retry refund
            </Button>
            <Button variant="outline" loading={busy === "completed"} disabled={!!busy || !note.trim()} onClick={() => run("completed")}>
              Mark completed
            </Button>
          </div>
        </>
      ) : (
        <>
          <p className="mb-3 text-sm text-ink-soft">{viaStripe ? `Stripe is refunding ${pence(record.amountPence)} to the customer's card — this completes on its own. Only use these buttons if you settled it another way.` : `Pay ${pence(record.amountPence)} back to the customer (card refund or bank transfer), then mark it completed with the reference. If it can't be paid, mark it failed with the reason.`}</p>
          <Textarea label="Reference or failure reason" name="rf-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Refund reference — or why it failed" className="min-h-16" />
          <div className="mt-4 flex flex-wrap gap-2">
            <Button icon={<CheckCircle2 className="size-4" />} loading={busy === "completed"} disabled={!!busy || !note.trim()} onClick={() => run("completed")}>
              Mark refunded
            </Button>
            <Button variant="ghost" className="text-danger" icon={<XCircle className="size-4" />} loading={busy === "failed"} disabled={!!busy || !note.trim()} onClick={() => run("failed")}>
              Mark failed
            </Button>
          </div>
        </>
      )}
    </Modal>
  );
}

/** Admin cancels one booking through the server (policy refund, or a full refund when Ginnara cancels) */
export function AdminCancelModal({ booking, onClose }: { booking: Booking; onClose: () => void }) {
  const { success, error } = useToast();
  // After the start the usual reason is that the cleaner didn't turn up, so a full refund comes first
  const [started] = useState(() => !isUpcoming(booking));
  const [full, setFull] = useState(started);
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    adminCancelPreviewAction(booking.ref, full).then((r) => {
      if (!live) return;
      if (r.ok) {
        setPreview(r.preview);
        setProblem("");
      } else setProblem(r.error);
    });
    return () => {
      live = false;
    };
  }, [booking.ref, full]);

  const confirm = async () => {
    setBusy(true);
    const r = await adminCancelBookingAction(booking.ref, reason, full);
    setBusy(false);
    if (!r.ok) return error("Couldn't cancel", r.error);
    upsertLocal("bookings", r.booking);
    success("Booking cancelled", `${booking.ref}${r.booking.refund?.amountPence ? ` · refund ${pence(r.booking.refund.amountPence)} pending` : ""}`);
    onClose();
  };

  return (
    <Modal
      open
      onClose={busy ? () => undefined : onClose}
      title={`Cancel ${booking.ref}?`}
      description={`${booking.customer.name} · ${formatDate(booking.date)} at ${booking.time}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Go back
          </Button>
          <Button variant="danger" loading={busy} disabled={!preview || !reason.trim()} onClick={confirm}>
            Confirm cancellation
          </Button>
        </>
      }
    >
      {problem ? (
        <p role="alert" className="rounded-2xl bg-danger/10 px-4 py-3 text-sm font-medium text-danger">
          {problem}
        </p>
      ) : !preview ? (
        <Spinner label="Working out the refund" />
      ) : (
        <div className="space-y-4">
          {booking.series && <p className="rounded-2xl bg-brand/10 px-4 py-3 text-sm">Only this visit ({seriesLabel(booking)}) is cancelled — the plan continues. Use Regular plans to stop the whole plan.</p>}
          <dl className="grid grid-cols-2 gap-2 rounded-2xl bg-cream-2 p-4 text-sm">
            <dt className="text-ink-soft">Time before start</dt>
            <dd className="text-right font-semibold">{started ? "Already started" : `${Math.max(0, Math.floor(preview.hours))}h`}</dd>
            <dt className="text-ink-soft">Payment</dt>
            <dd className="text-right font-semibold">{preview.paymentStatus === "paid" ? `Paid ${pence(preview.chargedPence)}` : PAYMENT_LABEL[preview.paymentStatus]}</dd>
            <dt className="text-ink-soft">Refund</dt>
            <dd className="text-right font-semibold">
              {preview.pct}% · {pence(preview.refundPence)}
            </dd>
            <dt className="text-ink-soft">{preview.chargeNowPence ? "Fee (charged now)" : "Cancellation fee"}</dt>
            <dd className="text-right font-semibold">{pence(preview.feePence)}</dd>
          </dl>
          <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-line px-4 py-3 text-sm">
            <input type="checkbox" checked={full} onChange={(e) => setFull(e.target.checked)} className="mt-0.5 size-4" />
            <span>
              <span className="font-semibold">{started ? "Our cleaner didn't turn up or couldn't do it — full refund" : "Cancelled by Ginnara — full refund"}</span>
              <span className="block text-ink-soft">{started ? "Untick if it was the customer's fault (e.g. nobody was home): they then pay the full price." : "Use when we can't do the clean (e.g. no cleaner available). Otherwise the customer's cancellation policy applies."}</span>
            </span>
          </label>
          <details className="text-sm">
            <summary className="cursor-pointer font-semibold">Cancellation policy</summary>
            <ul className="mt-2 space-y-1 text-ink-soft">
              {POLICY_LINES.map((l) => (
                <li key={l}>• {l}</li>
              ))}
            </ul>
          </details>
          <Textarea label="Reason (required)" name="admin-cancel-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why is this booking being cancelled?" className={cn("min-h-16")} />
        </div>
      )}
    </Modal>
  );
}
