"use client";

import { AlertTriangle, Banknote, CalendarClock, CreditCard, Download, Hourglass, RotateCcw, Wallet, XCircle } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { adminPaymentsAction, type AdminPayment } from "@/lib/actions/admin";
import { CHARGE_BEFORE_HOURS, hoursUntil, londonTime, PAY_CUTOFF_HOURS } from "@/lib/policy";
import { Modal } from "@/components/common/Modal";
import type { Booking, PaymentStatus } from "@/types";
import { Button } from "@/components/common/Button";
import { useToast } from "@/components/common/Toast";
import { Badge, DemoNote, PillTabs } from "@/components/common/ui";
import { DataTable } from "@/components/dashboard/DataTable";
import { Panel, StatCard } from "@/components/dashboard/DashboardShell";
import { useStore } from "@/hooks/useStore";
import { downloadCsv, logActivity, PAYMENT_LABEL, paymentMethodOf, paymentStatusOf } from "@/lib/admin";
import { PRO_SHARE } from "@/lib/pros";
import { stripeKey } from "@/lib/stripe-client";
import { patch } from "@/lib/storage";
import { formatDate, formatDateTime, gbp2, toISODate } from "@/lib/utils";
import { ProPhoto } from "@/components/common/ProPhoto";

const pence = (p: number) => gbp2(p / 100);
const TONE: Record<PaymentStatus, "success" | "warning" | "danger" | "neutral"> = { paid: "success", authorised: "warning", processing: "warning", failed: "danger", requires_action: "danger", expired: "neutral", partially_refunded: "danger", refunded: "danger", voided: "neutral" };

export function PaymentsAdmin() {
  const cards = !!stripeKey();
  const [tab, setTab] = useState<"card" | "transactions" | "payouts">(cards ? "card" : "transactions");
  return (
    <div className="space-y-5">
      {stripeKey() ? (
        <p className="rounded-2xl bg-cream-2 px-4 py-3 text-sm text-ink-soft">
          {stripeKey().startsWith("pk_test_") && <strong className="text-[#9a6b00]">Stripe TEST mode — no real money moves. </strong>}
          Customers pay the first cleaning when they book; every later cleaning is charged automatically 24h before it starts (retried at 12h and 6h). A cleaning still unpaid 4h before is cancelled — only that one. Refunds go back to the card automatically. Payments are only ever marked paid by Stripe.
        </p>
      ) : (
        <DemoNote>Stripe isn&apos;t connected yet, so no card is really charged. Bookings are marked as paid 24h before each clean. Refunds are settled in Cancellations &amp; refunds.</DemoNote>
      )}
      <PillTabs value={tab} onChange={setTab} tabs={[...(cards ? [{ value: "card" as const, label: "Card payments" }] : []), { value: "transactions", label: "By booking" }, { value: "payouts", label: "Cleaner payouts" }]} />
      {tab === "card" ? <CardPayments /> : tab === "transactions" ? <Transactions /> : <Payouts />}
    </div>
  );
}

/* ---------------- Card payments (Stripe) ---------------- */

const LEDGER: Record<string, { label: string; tone: "success" | "warning" | "danger" | "neutral" }> = {
  succeeded: { label: "Successful", tone: "success" },
  processing: { label: "Processing", tone: "warning" },
  requires_payment: { label: "Pending", tone: "warning" },
  failed: { label: "Failed", tone: "danger" },
  requires_action: { label: "Requires action", tone: "danger" },
  refunded: { label: "Refunded", tone: "neutral" },
  partially_refunded: { label: "Part refunded", tone: "neutral" },
  canceled: { label: "Cancelled", tone: "neutral" },
};
const KIND: Record<string, string> = { initial: "First payment", recurring: "Automatic", pay_now: "Paid by customer", fee: "Cancellation fee" };
type CardFilter = "all" | "succeeded" | "failed" | "pending" | "requires_action" | "upcoming" | "unpaid_cancelled";
const ukTime = (ms: number) => new Date(ms).toLocaleString("en-GB", { timeZone: "Europe/London", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function CardPayments() {
  const bookings = useStore("bookings");
  const [rows, setRows] = useState<AdminPayment[] | null>(null);
  const [installed, setInstalled] = useState(true);
  const [filter, setFilter] = useState<CardFilter>("all");
  const [open, setOpen] = useState<AdminPayment | null>(null);
  useEffect(() => {
    let live = true;
    adminPaymentsAction()
      .catch(() => null)
      .then((r) => {
        if (!live) return;
        setRows(r?.ok ? r.payments : []);
        setInstalled(r?.ok ? r.installed : true);
      });
    return () => {
      live = false;
    };
  }, []);
  const byRef = useMemo(() => new Map(bookings.map((b) => [b.ref, b])), [bookings]);
  const list = rows ?? [];
  const upcoming = bookings.filter((b) => b.billing === "stripe" && (b.status === "pending" || b.status === "confirmed") && (b.paymentStatus ?? "authorised") === "authorised" && hoursUntil(b) > PAY_CUTOFF_HOURS && hoursUntil(b) <= CHARGE_BEFORE_HOURS + 48).sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`));
  const awaiting = bookings.filter((b) => b.billing === "stripe" && (b.status === "pending" || b.status === "confirmed") && (b.paymentStatus === "failed" || b.paymentStatus === "requires_action"));
  const unpaidCancelled = bookings.filter((b) => b.cancellation?.reasonCode === "payment_not_received_before_cutoff").sort((a, b) => b.date.localeCompare(a.date));
  const count = (f: (p: AdminPayment) => boolean) => list.filter(f).length;
  const shown = list.filter((p) => filter === "all" || (filter === "pending" ? p.status === "processing" || p.status === "requires_payment" : p.status === filter));
  const name = (p: AdminPayment) => (p.bookingRef && byRef.get(p.bookingRef)?.customer.name) || "—";

  if (!installed)
    return (
      <Panel>
        <p className="flex items-start gap-2 text-sm text-danger">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" /> The payments tables aren&apos;t installed yet. Run supabase/migrations/0008_payments.sql in Supabase → SQL Editor.
        </p>
      </Panel>
    );
  return (
    <>
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <StatCard label="Successful payments" value={gbp2(list.filter((p) => p.status === "succeeded" || p.status === "partially_refunded").reduce((t, p) => t + p.amountPence, 0) / 100)} icon={Banknote} tone="mint" hint={`${count((p) => p.status === "succeeded")} payments`} />
        <StatCard label="Upcoming automatic" value={upcoming.length} icon={CalendarClock} tone="sky" hint="Next 3 days" />
        <StatCard label="Awaiting payment" value={awaiting.length} icon={AlertTriangle} tone="sun" hint="Failed or needs customer action" />
        <StatCard label="Cancelled — unpaid" value={unpaidCancelled.length} icon={XCircle} tone="blush" hint={`Not paid ${PAY_CUTOFF_HOURS}h before`} />
      </div>
      <Panel>
        <PillTabs
          className="mb-5"
          value={filter}
          onChange={setFilter}
          tabs={[
            { value: "all", label: "All", count: list.length },
            { value: "succeeded", label: "Successful", count: count((p) => p.status === "succeeded") },
            { value: "failed", label: "Failed", count: count((p) => p.status === "failed") },
            { value: "pending", label: "Pending", count: count((p) => p.status === "processing" || p.status === "requires_payment") },
            { value: "requires_action", label: "Requires action", count: count((p) => p.status === "requires_action") },
            { value: "upcoming", label: "Upcoming automatic", count: upcoming.length },
            { value: "unpaid_cancelled", label: "Cancelled — unpaid", count: unpaidCancelled.length },
          ]}
        />
        {filter === "upcoming" ? (
          <DataTable
            rows={upcoming}
            rowKey={(b) => b.ref}
            pageSize={10}
            searchText={(b) => `${b.ref} ${b.customer.name} ${b.customer.email}`}
            searchPlaceholder="Search ref or customer"
            columns={[
              { key: "when", header: "Will be charged", render: (b) => ukTime(londonTime(b.date, b.time).getTime() - CHARGE_BEFORE_HOURS * 3_600_000) },
              {
                key: "booking",
                header: "Booking",
                render: (b) => (
                  <span>
                    <span className="block">{b.ref}</span>
                    <span className="text-xs text-muted">
                      {b.date} {b.time}
                    </span>
                  </span>
                ),
              },
              { key: "customer", header: "Customer", render: (b) => b.customer.name },
              { key: "card", header: "Card", render: (b) => b.card ?? (b.cardMissing ? <span className="text-danger">No card yet</span> : "—") },
              { key: "amount", header: "Amount", render: (b) => <span className="font-semibold">{gbp2(b.pricing.total)}</span> },
            ]}
          />
        ) : filter === "unpaid_cancelled" ? (
          <DataTable
            rows={unpaidCancelled}
            rowKey={(b) => b.ref}
            pageSize={10}
            searchText={(b) => `${b.ref} ${b.customer.name} ${b.customer.email}`}
            searchPlaceholder="Search ref or customer"
            columns={[
              {
                key: "booking",
                header: "Booking",
                render: (b) => (
                  <span>
                    <span className="block">{b.ref}</span>
                    <span className="text-xs text-muted">{b.serviceName}</span>
                  </span>
                ),
              },
              { key: "when", header: "Was on", render: (b) => `${formatDate(b.date)} ${b.time}` },
              { key: "customer", header: "Customer", render: (b) => b.customer.name },
              { key: "reason", header: "Last payment problem", render: (b) => <span className="text-xs">{b.payment?.failureReason ?? (b.cardMissing ? "No card" : "—")}</span> },
              { key: "at", header: "Cancelled", render: (b) => (b.cancelledAt ? formatDateTime(b.cancelledAt) : "—") },
            ]}
          />
        ) : rows === null ? (
          <p className="text-sm text-muted">Loading…</p>
        ) : (
          <DataTable
            rows={shown}
            rowKey={(p) => p.id}
            pageSize={12}
            searchText={(p) => `${p.bookingRef ?? ""} ${name(p)} ${p.intentId ?? ""} ${p.customerId}`}
            searchPlaceholder="Search customer, booking or Stripe ref"
            columns={[
              { key: "date", header: "Date", sortValue: (p) => p.paidAt ?? p.createdAt, render: (p) => <span className="text-sm">{formatDateTime(p.paidAt ?? p.createdAt)}</span> },
              {
                key: "customer",
                header: "Customer",
                sortValue: (p) => name(p),
                render: (p) => (
                  <span>
                    <span className="block">{name(p)}</span>
                    <span className="text-xs text-muted">{p.bookingRef ?? "—"}</span>
                  </span>
                ),
              },
              { key: "kind", header: "Type", render: (p) => <span className="text-sm">{KIND[p.kind] ?? p.kind}</span> },
              { key: "amount", header: "Amount", sortValue: (p) => p.amountPence, render: (p) => <span className="font-semibold">{pence(p.amountPence)}</span> },
              { key: "status", header: "Status", render: (p) => <Badge tone={LEDGER[p.status]?.tone ?? "neutral"}>{LEDGER[p.status]?.label ?? p.status}</Badge> },
              { key: "ref", header: "Stripe ref", render: (p) => <span className="font-mono text-xs break-all">{p.intentId ?? "—"}</span> },
              {
                key: "open",
                header: "",
                className: "text-right",
                render: (p) => (
                  <Button size="sm" variant="soft" onClick={() => setOpen(p)}>
                    Details
                  </Button>
                ),
              },
            ]}
          />
        )}
      </Panel>
      <Modal open={!!open} onClose={() => setOpen(null)} title={open ? `${KIND[open.kind] ?? "Payment"} · ${pence(open.amountPence)}` : ""} description={open ? `${name(open)} · ${open.bookingRef ?? "no booking"}` : ""}>
        {open && (
          <div className="space-y-4 text-sm">
            <dl className="space-y-1 rounded-2xl bg-cream-2 p-4">
              {[["Status", LEDGER[open.status]?.label ?? open.status], ["Card", open.card ?? "—"], ["Stripe payment", open.intentId ?? "—"], ["Created", formatDateTime(open.createdAt)], ["Paid", open.paidAt ? formatDateTime(open.paidAt) : "—"], ...(open.failure ? [["Failure", `${open.failure}${open.failureCode ? ` (${open.failureCode})` : ""}`]] : [])].map(([k, v]) => (
                <div key={k} className="flex justify-between gap-4">
                  <dt className="text-ink-soft">{k}</dt>
                  <dd className="text-right font-semibold break-all">{v}</dd>
                </div>
              ))}
            </dl>
            {open.attempts.length > 0 && (
              <div>
                <p className="mb-2 font-semibold">Attempts for this booking</p>
                <ul className="space-y-1">
                  {open.attempts.map((a) => (
                    <li key={`${a.kind}-${a.no}`} className="flex justify-between gap-3 rounded-xl border border-line px-3 py-2">
                      <span>
                        #{a.no} · {formatDateTime(a.at)}
                        {a.message ? (
                          <span className="block text-xs text-danger">
                            {a.message}
                            {a.code ? ` (${a.code})` : ""}
                          </span>
                        ) : null}
                      </span>
                      <Badge tone={a.status === "succeeded" ? "success" : a.status === "processing" ? "warning" : "danger"}>{a.status.replace("_", " ")}</Badge>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <p className="text-xs text-muted">Payments can only be marked paid by Stripe. To take a failed payment again, open the booking and press &quot;Charge card again&quot;.</p>
          </div>
        )}
      </Modal>
    </>
  );
}

function Transactions() {
  const bookings = useStore("bookings");
  const [filter, setFilter] = useState<"all" | PaymentStatus>("all");
  const [method, setMethod] = useState<"all" | "card" | "paypal">("all");

  // Amount kept / returned per booking: part refunds and late cancellations split the price
  const kept = (b: Booking) => (b.refundAmount !== undefined ? b.pricing.total - b.refundAmount : b.pricing.total);
  const returned = (b: Booking) => b.refundAmount ?? b.pricing.total;
  const sum = (s: PaymentStatus) => bookings.filter((b) => paymentStatusOf(b) === s).reduce((t, b) => t + (s === "refunded" ? returned(b) : kept(b)), 0);
  const refundedTotal = bookings.filter((b) => paymentStatusOf(b) === "refunded" || paymentStatusOf(b) === "partially_refunded").reduce((t, b) => t + returned(b), 0);
  const collected = sum("paid") + sum("partially_refunded");
  const rows = bookings.filter((b) => (filter === "all" || paymentStatusOf(b) === filter) && (method === "all" || paymentMethodOf(b) === method)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return (
    <>
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <StatCard label="Collected" value={gbp2(collected)} icon={Banknote} tone="mint" hint={`${bookings.filter((b) => paymentStatusOf(b) === "paid").length} paid bookings`} />
        <StatCard label="Not charged yet" value={gbp2(sum("authorised"))} icon={Hourglass} tone="sun" hint="Charged 24h before each clean" />
        <StatCard label="Refunded" value={gbp2(refundedTotal)} icon={RotateCcw} tone="blush" hint="Includes 50% late-cancellation refunds" />
        <StatCard label="Net revenue" value={gbp2(collected)} icon={Wallet} tone="sky" hint={`Platform share ≈ ${gbp2(collected * (1 - PRO_SHARE))}`} />
      </div>
      <Panel>
        <PillTabs className="mb-5" value={filter} onChange={setFilter} tabs={(["all", "authorised", "paid", "failed", "requires_action", "expired", "partially_refunded", "refunded", "voided"] as const).map((s) => ({ value: s, label: s === "all" ? "All" : PAYMENT_LABEL[s], count: s === "all" ? bookings.length : bookings.filter((b) => paymentStatusOf(b) === s).length }))} />
        <DataTable
          rows={rows}
          rowKey={(b) => b.ref}
          pageSize={10}
          searchText={(b) => `${b.ref} ${b.customer.name} ${b.customer.email}`}
          searchPlaceholder="Search ref or customer"
          toolbar={
            <>
              <select aria-label="Payment method" value={method} onChange={(e) => setMethod(e.target.value as typeof method)} className="h-9 rounded-full border border-line bg-white px-3 text-sm font-semibold">
                <option value="all">All methods</option>
                <option value="card">Card</option>
                <option value="paypal">PayPal</option>
              </select>
              <Button
                size="sm"
                variant="soft"
                icon={<Download className="size-4" />}
                onClick={() => {
                  downloadCsv(`ginnara-transactions-${toISODate(new Date())}.csv`, [["Transaction", "Booking", "Date", "Customer", "Method", "Status", "Amount (£)"], ...rows.map((b) => [`TX-${b.ref.slice(3)}`, b.ref, b.createdAt.slice(0, 10), b.customer.name, paymentMethodOf(b), PAYMENT_LABEL[paymentStatusOf(b)], b.pricing.total.toFixed(2)])]);
                  logActivity("Payments", `Exported ${rows.length} transactions to CSV`);
                }}
              >
                Export CSV
              </Button>
            </>
          }
          columns={[
            {
              key: "tx",
              header: "Transaction",
              sortValue: (b) => b.createdAt,
              render: (b) => (
                <span>
                  <span className="block font-semibold">TX-{b.ref.slice(3)}</span>
                  <span className="text-xs text-muted">{formatDateTime(b.createdAt)}</span>
                </span>
              ),
            },
            {
              key: "booking",
              header: "Booking",
              render: (b) => (
                <span>
                  <span className="block">{b.ref}</span>
                  <span className="text-xs text-muted">{b.serviceName}</span>
                </span>
              ),
            },
            { key: "customer", header: "Customer", sortValue: (b) => b.customer.name, render: (b) => b.customer.name },
            {
              key: "method",
              header: "Method",
              render: (b) => (
                <span className="inline-flex items-center gap-1.5">
                  <CreditCard className="size-4 text-muted" />
                  {paymentMethodOf(b) === "card" ? "Card" : "PayPal"}
                </span>
              ),
            },
            { key: "amount", header: "Amount", sortValue: (b) => b.pricing.total, render: (b) => <span className="font-semibold">{gbp2(b.pricing.total)}</span> },
            { key: "status", header: "Status", render: (b) => <Badge tone={TONE[paymentStatusOf(b)]}>{PAYMENT_LABEL[paymentStatusOf(b)]}</Badge> },
            {
              key: "actions",
              header: "",
              className: "text-right",
              render: (b) => {
                const r = b.refund;
                if (r && (r.status === "pending" || r.status === "failed"))
                  return (
                    <Badge tone={r.status === "failed" ? "danger" : "warning"}>
                      Refund {pence(r.amountPence)} {r.status}
                    </Badge>
                  );
                if (paymentStatusOf(b) === "failed") return <span className="text-xs font-semibold text-danger">{b.payment?.failureReason ?? "Card declined"}</span>;
                if (paymentStatusOf(b) === "authorised" && b.status !== "cancelled") return <span className="text-xs text-muted">Charged 24h before</span>;
                return <span className="text-xs text-muted">{b.refundedAt ? formatDate(b.refundedAt.slice(0, 10)) : "—"}</span>;
              },
            },
          ]}
        />
      </Panel>
    </>
  );
}

function Payouts() {
  const pros = useStore("pros").filter((p) => p.status === "approved");
  const bookings = useStore("bookings");
  const { success } = useToast();
  const rows = pros.map((p) => {
    const done = bookings.filter((b) => b.proId === p.id && b.status === "completed");
    const unpaid = done.filter((b) => !p.lastPayoutAt || b.date > p.lastPayoutAt.slice(0, 10));
    return { pro: p, jobs: done.length, earned: done.reduce((s, b) => s + b.pricing.total * PRO_SHARE, 0), owed: unpaid.reduce((s, b) => s + b.pricing.total * PRO_SHARE, 0), unpaidJobs: unpaid.length };
  });
  const totalOwed = rows.reduce((s, r) => s + r.owed, 0);
  return (
    <Panel
      title={`Payouts owed: ${gbp2(totalOwed)}`}
      action={
        <Button
          size="sm"
          disabled={totalOwed <= 0}
          onClick={() => {
            rows.filter((r) => r.owed > 0).forEach((r) => patch("pros", (x) => x.id === r.pro.id, { lastPayoutAt: new Date().toISOString() }));
            logActivity("Payments", `Ran payouts for all cleaners (${gbp2(totalOwed)})`);
            success("Payout run recorded", `${gbp2(totalOwed)}. Remember to pay it by bank transfer.`);
          }}
        >
          Pay all
        </Button>
      }
    >
      <DataTable
        rows={rows}
        rowKey={(r) => r.pro.id}
        columns={[
          {
            key: "pro",
            header: "Cleaner",
            sortValue: (r) => r.pro.name,
            render: (r) => (
              <span className="flex items-center gap-3">
                <span className="relative size-9 shrink-0 overflow-hidden rounded-full">
                  <ProPhoto pro={r.pro} sizes="36px" className="text-xs" />
                </span>
                <span className="font-semibold">{r.pro.name}</span>
              </span>
            ),
          },
          { key: "jobs", header: "Completed jobs", sortValue: (r) => r.jobs, render: (r) => r.jobs },
          { key: "earned", header: "Earned", sortValue: (r) => r.earned, render: (r) => gbp2(r.earned) },
          { key: "last", header: "Last payout", render: (r) => (r.pro.lastPayoutAt ? formatDateTime(r.pro.lastPayoutAt) : "Never") },
          { key: "owed", header: "Owed now", sortValue: (r) => r.owed, render: (r) => <span className="font-semibold">{gbp2(r.owed)}</span> },
          {
            key: "pay",
            header: "",
            className: "text-right",
            render: (r) => (
              <Button
                size="sm"
                variant="soft"
                disabled={r.owed <= 0}
                onClick={() => {
                  patch("pros", (x) => x.id === r.pro.id, { lastPayoutAt: new Date().toISOString() });
                  logActivity("Payments", `Recorded payout of ${gbp2(r.owed)}`, r.pro.name);
                  success("Payout recorded", `${gbp2(r.owed)} to ${r.pro.name}`);
                }}
              >
                Pay {r.owed > 0 ? gbp2(r.owed) : ""}
              </Button>
            ),
          },
        ]}
      />
      <p className="mt-3 text-xs text-muted">Cleaners keep {PRO_SHARE * 100}% of each completed booking.</p>
    </Panel>
  );
}
