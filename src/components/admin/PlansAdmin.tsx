"use client";

import { AlertTriangle, ChevronDown, Repeat, XCircle } from "lucide-react";
import { useEffect, useState } from "react";
import type { BookingSeries } from "@/types";
import { Button } from "@/components/common/Button";
import { Textarea } from "@/components/common/Field";
import { Modal } from "@/components/common/Modal";
import { useToast } from "@/components/common/Toast";
import { Badge, PillTabs, Spinner, StatusBadge } from "@/components/common/ui";
import { Panel, StatCard } from "@/components/dashboard/DashboardShell";
import { useStore } from "@/hooks/useStore";
import { adminCancelPlanAction, adminPlanPreviewAction, adminSeriesAction } from "@/lib/actions/admin";
import { PAYMENT_LABEL, paymentStatusOf } from "@/lib/admin";
import { isUpcoming } from "@/lib/policy";
import { planName } from "@/lib/series";
import { upsertLocal } from "@/lib/storage";
import { cn, formatDate, formatDateTime, gbp2 } from "@/lib/utils";

const pence = (p: number) => gbp2(p / 100);
type Filter = "active_weekly" | "active_fortnightly" | "cancelled" | "all";

/** Admin → Regular plans: weekly / fortnightly plans, their visits, and stopping a whole plan */
export function PlansAdmin() {
  const bookings = useStore("bookings");
  const pros = useStore("pros");
  const [plans, setPlans] = useState<BookingSeries[] | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [open, setOpen] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState<BookingSeries | null>(null);
  const version = bookings.filter((b) => b.series).map((b) => `${b.ref}${b.status}`).join("|");

  useEffect(() => {
    let live = true;
    adminSeriesAction().then((list) => live && setPlans(list));
    return () => {
      live = false;
    };
  }, [version]);

  if (!plans) return <Spinner label="Loading plans" />;
  // 2–3 times a week: the linked day plans are one plan here (one row, all days' visits)
  const weekday = (iso: string) => (new Date(`${iso}T12:00:00Z`).getUTCDay() + 6) % 7;
  const grouped = [...plans.reduce((m, x) => m.set(x.groupId ?? x.id, [...(m.get(x.groupId ?? x.id) ?? []), x]), new Map<string, BookingSeries[]>())].map(([key, days]) => {
    const sorted = days.sort((a, b) => weekday(a.anchorDate) - weekday(b.anchorDate) || a.time.localeCompare(b.time));
    const main = days.find((d) => d.id === key) ?? sorted[0];
    return { ...main, active: days.some((d) => d.active), days: sorted };
  });
  const shown = grouped.filter((p) => (filter === "all" ? true : filter === "cancelled" ? !p.active : p.active && p.frequency === (filter === "active_weekly" ? "weekly" : "fortnightly")));

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label="Active weekly plans" value={grouped.filter((p) => p.active && p.frequency === "weekly").length} icon={Repeat} tone="mint" />
        <StatCard label="Active fortnightly plans" value={grouped.filter((p) => p.active && p.frequency === "fortnightly").length} icon={Repeat} tone="sun" />
        <StatCard label="Cancelled plans" value={grouped.filter((p) => !p.active).length} icon={XCircle} tone="blush" />
      </div>
      <Panel>
        <PillTabs
          className="mb-5"
          value={filter}
          onChange={setFilter}
          tabs={[
            { value: "all", label: "All", count: grouped.length },
            { value: "active_weekly", label: "Active weekly", count: grouped.filter((p) => p.active && p.frequency === "weekly").length },
            { value: "active_fortnightly", label: "Active fortnightly", count: grouped.filter((p) => p.active && p.frequency === "fortnightly").length },
            { value: "cancelled", label: "Cancelled", count: grouped.filter((p) => !p.active).length },
          ]}
        />
        {shown.length === 0 ? (
          <p className="rounded-2xl bg-cream-2 px-4 py-6 text-center text-sm text-ink-soft">No plans here yet.</p>
        ) : (
          <ul className="space-y-3">
            {shown.map((p) => {
              const visits = bookings.filter((b) => p.days.some((d) => d.id === b.series?.id)).sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`));
              const upcoming = visits.filter(isUpcoming);
              const single = visits.filter((b) => b.status === "cancelled" && b.cancellation?.type !== "plan").length;
              const byPlan = visits.filter((b) => b.status === "cancelled" && b.cancellation?.type === "plan").length;
              const regular = pros.find((x) => x.id === p.proId);
              const expanded = open === p.id;
              return (
                <li key={p.id} className={cn("rounded-2xl border", p.active ? "border-line bg-white" : "border-dashed border-line bg-cream-2/60")}>
                  <div className="flex flex-wrap items-start justify-between gap-3 p-4">
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-2 font-bold">
                        {planName(p)} · {p.template.serviceName}
                        <Badge tone={p.active ? "success" : "neutral"}>{p.active ? "Active" : "Cancelled"}</Badge>
                      </p>
                      <p className="text-sm text-ink-soft">
                        {p.template.customer.name} · {p.template.address.postcode} · {p.days.map((d) => `${formatDate(d.anchorDate, { weekday: "long" })}s at ${d.time}`).join(" and ")} · {regular ? `regular cleaner ${regular.name}` : "no regular cleaner"}
                      </p>
                      <p className="mt-1 text-xs text-muted">
                        {p.id} · started {formatDate(p.createdAt.slice(0, 10))} · {upcoming.length} upcoming · {visits.filter((b) => b.status === "completed").length} completed · {single} cancelled individually · {byPlan} cancelled with the plan
                      </p>
                      {!p.active && (
                        <p className="mt-1 text-xs text-ink-soft">
                          Cancelled {p.endedAt ? formatDateTime(p.endedAt) : ""} by {p.cancelledBy === "admin" ? `admin${p.cancelledByName ? ` (${p.cancelledByName})` : ""}` : p.cancelledBy ?? "customer"}
                          {p.cancelReason ? ` — “${p.cancelReason}”` : ""}
                        </p>
                      )}
                    </div>
                    <div className="flex gap-2">
                      <Button size="sm" variant="soft" onClick={() => setOpen(expanded ? null : p.id)} icon={<ChevronDown className={cn("size-4 transition", expanded && "rotate-180")} />}>
                        Visits
                      </Button>
                      {p.active && (
                        <Button size="sm" variant="ghost" className="text-danger" onClick={() => setCancelling(p)}>
                          Cancel entire plan
                        </Button>
                      )}
                    </div>
                  </div>
                  {expanded && (
                    <div className="overflow-x-auto border-t border-line">
                      <table className="w-full min-w-[720px] text-sm">
                        <thead className="bg-cream-2 text-left text-xs text-muted uppercase">
                          <tr>
                            <th className="px-3 py-2">Visit</th>
                            <th className="px-3 py-2">Date</th>
                            <th className="px-3 py-2">Status</th>
                            <th className="px-3 py-2">Payment</th>
                            <th className="px-3 py-2">Refund</th>
                            <th className="px-3 py-2">Cancelled</th>
                            <th className="px-3 py-2">Cleaner</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line">
                          {visits.map((b) => (
                            <tr key={b.ref}>
                              <td className="px-3 py-2">
                                #{b.series!.index + 1}
                                {p.days.length > 1 && <span className="text-xs text-muted"> {formatDate(b.date, { weekday: "short" })}</span>}
                                <span className="block text-xs text-muted">{b.ref}</span>
                              </td>
                              <td className="px-3 py-2">
                                {formatDate(b.date, { weekday: "short", day: "numeric", month: "short" })} {b.time}
                              </td>
                              <td className="px-3 py-2">
                                <StatusBadge status={b.status} />
                              </td>
                              <td className="px-3 py-2 text-xs">{PAYMENT_LABEL[paymentStatusOf(b)]}</td>
                              <td className="px-3 py-2 text-xs">{b.refund && b.refund.status !== "not_applicable" ? `${pence(b.refund.amountPence)} · ${b.refund.status}` : b.refund?.feePence ? `fee ${pence(b.refund.feePence)}` : "—"}</td>
                              <td className="px-3 py-2 text-xs">{b.cancellation ? (b.cancellation.type === "plan" ? "With the plan" : "Individually") + ` · ${b.cancellation.by}` : "—"}</td>
                              <td className="px-3 py-2 text-xs">{pros.find((x) => x.id === (b.proId ?? b.cancellation?.prevProId))?.name ?? "—"}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Panel>
      {cancelling && <AdminPlanCancelModal plan={cancelling} onClose={() => setCancelling(null)} />}
    </div>
  );
}

type PlanPreview = Extract<Awaited<ReturnType<typeof adminPlanPreviewAction>>, { ok: true }>;

function AdminPlanCancelModal({ plan, onClose }: { plan: BookingSeries; onClose: () => void }) {
  const { success, error, info } = useToast();
  const [full, setFull] = useState(false);
  const [reason, setReason] = useState("");
  const [data, setData] = useState<PlanPreview | null>(null);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    adminPlanPreviewAction(plan.id, full).then((r) => {
      if (!live) return;
      if (r.ok) setData(r);
      else setProblem(r.error);
    });
    return () => {
      live = false;
    };
  }, [plan.id, full]);

  const confirm = async () => {
    setBusy(true);
    const r = await adminCancelPlanAction(plan.id, reason, full);
    setBusy(false);
    if (!r.ok) return error("Couldn't cancel the plan", r.error);
    r.bookings.forEach((b) => upsertLocal("bookings", b));
    success("Plan cancelled", `${r.bookings.length} upcoming visit(s) cancelled${r.refundPence ? ` · refunds pending ${pence(r.refundPence)}` : ""}.`);
    if (r.problems.length) info("Some visits need attention", r.problems.join(" · "));
    onClose();
  };

  return (
    <Modal
      open
      size="lg"
      onClose={busy ? () => undefined : onClose}
      title={`Cancel ${plan.template.customer.name}'s ${planName(plan).toLowerCase()} plan?`}
      description={`${plan.id} · ${plan.template.serviceName}${plan.groupId ? ` · all ${plan.perWeek} days of this plan are cancelled together` : ""}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Keep plan
          </Button>
          <Button variant="danger" loading={busy} disabled={!data || !reason.trim()} onClick={confirm}>
            Cancel entire plan
          </Button>
        </>
      }
    >
      {problem ? (
        <p role="alert" className="rounded-2xl bg-danger/10 px-4 py-3 text-sm font-medium text-danger">
          {problem}
        </p>
      ) : !data ? (
        <Spinner label="Checking upcoming visits" />
      ) : (
        <div className="space-y-4">
          <p className="flex items-start gap-2 rounded-2xl bg-danger/10 px-4 py-3 text-sm">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-danger" /> The plan stops for good and {data.rows.length} upcoming visit(s) are cancelled, each refunded on its own. {data.completed} completed and {data.alreadyCancelled} already-cancelled visit(s) are not touched.
          </p>
          {data.rows.length > 0 && (
            <div className="overflow-x-auto rounded-2xl border border-line">
              <table className="w-full min-w-[480px] text-sm">
                <thead className="bg-cream-2 text-left text-xs text-muted uppercase">
                  <tr>
                    <th className="px-3 py-2">Date</th>
                    <th className="px-3 py-2">Payment</th>
                    <th className="px-3 py-2 text-right">Refund</th>
                    <th className="px-3 py-2 text-right">Fee</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {data.rows.map((r) => (
                    <tr key={r.ref}>
                      <td className="px-3 py-2">
                        {formatDate(r.date, { weekday: "short", day: "numeric", month: "short" })} {r.time}
                      </td>
                      <td className="px-3 py-2">{r.paymentStatus === "paid" ? `Paid ${pence(r.chargedPence)}` : PAYMENT_LABEL[r.paymentStatus]}</td>
                      <td className="px-3 py-2 text-right">{r.chargedPence ? `${pence(r.refundPence)} (${r.pct}%)` : "—"}</td>
                      <td className="px-3 py-2 text-right">{pence(r.feePence)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="text-sm">
            Refunds due: <strong>{pence(data.totals.refundPence)}</strong> · Fees: <strong>{pence(data.totals.feePence)}</strong>
          </p>
          <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-line px-4 py-3 text-sm">
            <input type="checkbox" checked={full} onChange={(e) => setFull(e.target.checked)} className="mt-0.5 size-4" />
            <span>
              <span className="font-semibold">Cancelled by Ginnara — full refund on every visit</span>
              <span className="block text-ink-soft">Otherwise the cancellation policy applies to each visit.</span>
            </span>
          </label>
          <Textarea label="Reason (required)" name="admin-plan-reason" value={reason} onChange={(e) => setReason(e.target.value)} className="min-h-16" />
        </div>
      )}
    </Modal>
  );
}
