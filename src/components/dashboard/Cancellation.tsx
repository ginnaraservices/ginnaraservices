"use client";

import { AlertTriangle, CalendarClock, CalendarX, Repeat, XCircle } from "lucide-react";
import { useEffect, useState } from "react";
import type { Booking, BookingSeries } from "@/types";
import type { Preview } from "@/lib/cancellation-server";
import { Button } from "@/components/common/Button";
import { Textarea } from "@/components/common/Field";
import { Modal } from "@/components/common/Modal";
import { useToast } from "@/components/common/Toast";
import { Badge, Spinner } from "@/components/common/ui";
import { useStore } from "@/hooks/useStore";
import { cancelPreviewAction, mySeriesAction, planCancelPreviewAction } from "@/lib/actions/bookings";
import { cancelBooking, cancelPlan, isUpcoming, POLICY, POLICY_LINES } from "@/lib/bookings";
import { planName } from "@/lib/series";
import { cn, formatDate, formatDateTime, gbp2 } from "@/lib/utils";

export const pence = (p: number) => gbp2(p / 100);

export function timeLeft(hours: number) {
  if (hours <= 0) return "Already started";
  const mins = Math.round(hours * 60);
  const d = Math.floor(mins / 1440);
  const h = Math.floor((mins % 1440) / 60);
  const m = mins % 60;
  return [d && `${d} day${d > 1 ? "s" : ""}`, h && `${h} hour${h > 1 ? "s" : ""}`, !d && m && `${m} min`].filter(Boolean).join(" ") || "Less than a minute";
}

const PAYMENT_TEXT: Record<string, string> = {
  authorised: `Not charged yet — your card is charged ${POLICY.fullRefundHours}h before`,
  processing: "Taking payment now",
  requires_action: "Waiting for you to confirm the payment",
  expired: "Not paid",
  paid: "Paid",
  failed: "Payment failed",
  voided: "Not charged",
  refunded: "Refunded",
  partially_refunded: "Partly refunded",
};

/** One-line money summary for a cancelled booking (never says "refunded" unless it really was) */
export function cancelSummary(b: Booking): string {
  if (b.cancellation?.reasonCode === "payment_not_received_before_cutoff") return "Cancelled — payment not received in time (nothing charged)";
  const r = b.refund;
  if (r) {
    if (r.status === "pending" || r.status === "processing") return `Refund ${pence(r.amountPence)} pending (${r.pct}%)${r.feePence ? ` · fee ${pence(r.feePence)}` : ""}`;
    if (r.status === "completed") return `Refunded ${pence(r.amountPence)} (${r.pct}%)${r.feePence ? ` · fee ${pence(r.feePence)}` : ""}`;
    if (r.status === "failed") return `Refund of ${pence(r.amountPence)} is delayed — our team is on it`;
    if (r.feePence) return `Cancellation fee ${pence(r.feePence)}${b.cancellation?.feeUncollected ? " (not collected)" : ""}`;
    return "Free cancellation — not charged";
  }
  if (b.refundPct === undefined) return "";
  return b.refundPct === 100 ? `Full refund · ${gbp2(b.refundAmount ?? 0)}` : b.refundPct > 0 ? `${b.refundPct}% refund · ${gbp2(b.refundAmount ?? 0)} back, ${gbp2(b.cancellationFee ?? 0)} fee` : `No refund · ${gbp2(b.cancellationFee ?? 0)} charged`;
}

function Row({ label, children, strong }: { label: string; children: React.ReactNode; strong?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2 text-sm">
      <dt className="text-ink-soft">{label}</dt>
      <dd className={cn("text-right", strong ? "font-extrabold text-ink" : "font-semibold")}>{children}</dd>
    </div>
  );
}

/** What the money outcome means, in plain words */
function OutcomeNote({ p }: { p: Preview }) {
  const text =
    p.outcome === "free"
      ? p.paymentStatus === "failed"
        ? "No cancellation fee applies."
        : "Free cancellation — you won't be charged anything."
      : p.outcome === "refund"
        ? `${pence(p.refundPence)} will be refunded to your card${p.feePence ? ` and ${pence(p.feePence)} kept as the cancellation fee` : ""}. Refunds usually reach your card within 5–10 working days.`
        : p.outcome === "fee_charged"
          ? `Your card hasn't been charged yet, so only the ${100 - p.pct}% cancellation fee of ${pence(p.feePence)} will be charged.`
          : p.outcome === "no_refund"
            ? `It's less than ${POLICY.noRefundHours} hours before your clean, so no refund is due.`
            : `A cancellation fee of ${pence(p.feePence)} applies. Your last payment failed, so our team will be in touch.`;
  return <p className={cn("rounded-2xl px-4 py-3 text-sm font-medium", p.outcome === "free" || p.outcome === "refund" ? "bg-success/10 text-ink" : "bg-sun/25 text-ink")}>{text}</p>;
}

/**
 * Cancel ONE cleaning: a one-off booking or one visit of a weekly/fortnightly plan.
 * The refund preview comes from the server; nothing changes until "Confirm cancellation".
 */
export function CancelModal({ booking, onClose, onCancelPlan }: { booking: Booking; onClose: () => void; onCancelPlan?: (seriesId: string) => void }) {
  const { success, error } = useToast();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [problem, setProblem] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const plan = booking.series && booking.series.frequency !== "once" ? planName(booking.series!).toLowerCase() : "";

  useEffect(() => {
    let live = true;
    cancelPreviewAction(booking.ref).then((r) => {
      if (!live) return;
      if (r.ok) setPreview(r.preview);
      else setProblem(r.error);
    });
    return () => {
      live = false;
    };
  }, [booking.ref]);

  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const p = await cancelBooking(booking.ref, reason);
      success(
        "Cleaning cancelled",
        p.outcome === "refund" ? `Refund of ${pence(p.refundPence)} is pending.` : p.outcome === "free" ? "You won't be charged." : p.outcome === "fee_charged" ? `Cancellation fee ${pence(p.feePence)} charged.` : "No refund is due.",
      );
      onClose();
    } catch (e) {
      error("Couldn't cancel", e instanceof Error ? e.message : "Please try again.");
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={busy ? () => undefined : onClose}
      title="Cancel your cleaning?"
      description={`${booking.ref}${plan ? ` · ${planName(booking.series!)} plan, visit ${booking.series!.index + 1}` : ""}`}
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Go back
          </Button>
          <Button variant="danger" onClick={confirm} loading={busy} disabled={!preview}>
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
        <Spinner label="Working out your refund" />
      ) : (
        <div className="space-y-4">
          {plan && (
            <div className="rounded-2xl bg-brand/10 px-4 py-3 text-sm">
              <p className="font-semibold">Only this cleaning is cancelled.</p>
              <p className="text-ink-soft">Your {plan} cleaning continues as normal — your other cleanings stay booked.</p>
              {onCancelPlan && (
                <button type="button" onClick={() => onCancelPlan(booking.series!.id)} className="mt-1 text-sm font-semibold text-danger underline underline-offset-2">
                  Cancel the entire {plan} service instead
                </button>
              )}
            </div>
          )}
          <dl className="divide-y divide-line rounded-2xl border border-line px-4">
            <Row label="Service">{preview.serviceName}</Row>
            <Row label="Cleaning date">{formatDate(preview.date, { weekday: "long", day: "numeric", month: "long" })}</Row>
            <Row label="Time">{preview.time}</Row>
            <Row label="Booking amount">{pence(preview.pricePence)}</Row>
            <Row label="Payment">{preview.paymentStatus === "paid" ? `Paid ${pence(preview.chargedPence)}` : PAYMENT_TEXT[preview.paymentStatus]}</Row>
            <Row label="Time remaining">{timeLeft(preview.hours)}</Row>
            <Row label="Refund eligibility">{preview.pct}%</Row>
            {preview.chargedPence > 0 && <Row label="Expected refund" strong>{pence(preview.refundPence)}</Row>}
            <Row label={preview.outcome === "fee_charged" ? "Cancellation fee (charged now)" : "Cancellation fee"} strong={preview.chargedPence === 0}>
              {pence(preview.feePence)}
            </Row>
          </dl>
          <OutcomeNote p={preview} />
          <details className="text-sm">
            <summary className="cursor-pointer font-semibold">Cancellation policy</summary>
            <ul className="mt-2 space-y-1 text-ink-soft">
              {POLICY_LINES.map((l) => (
                <li key={l}>• {l}</li>
              ))}
            </ul>
          </details>
          <Textarea label="Reason" optional name="cancel-reason" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Let us know why (optional)" className="min-h-16" />
        </div>
      )}
    </Modal>
  );
}

type PlanPreview = Extract<Awaited<ReturnType<typeof planCancelPreviewAction>>, { ok: true }>;

/** Cancel the ENTIRE weekly/fortnightly service: shows every affected cleaning before anything changes */
export function PlanCancelModal({ seriesId, onClose, onDone }: { seriesId: string; onClose: () => void; onDone?: () => void }) {
  const { success, error, info } = useToast();
  const [data, setData] = useState<PlanPreview | null>(null);
  const [problem, setProblem] = useState("");
  const [reason, setReason] = useState("");
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    planCancelPreviewAction(seriesId).then((r) => {
      if (!live) return;
      if (r.ok) setData(r);
      else setProblem(r.error);
    });
    return () => {
      live = false;
    };
  }, [seriesId]);

  const freq = data ? planName(data).toLowerCase() : "repeat";
  const confirm = async () => {
    if (busy || !agree) return;
    setBusy(true);
    try {
      const r = await cancelPlan(seriesId, reason);
      success(`Your ${freq} service is cancelled`, `${r.bookings.length} upcoming cleaning(s) cancelled.${r.refundPence ? ` Refunds pending: ${pence(r.refundPence)}.` : ""}`);
      if (r.problems.length) info("Some cleanings need our attention", "Our team will check them and contact you.");
      onDone?.();
      onClose();
    } catch (e) {
      error("Couldn't cancel your service", e instanceof Error ? e.message : "Please try again.");
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={busy ? () => undefined : onClose}
      title={`Cancel your entire ${freq} cleaning service?`}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Keep my service
          </Button>
          <Button variant="danger" onClick={confirm} loading={busy} disabled={!data || !agree}>
            Confirm cancellation of entire service
          </Button>
        </>
      }
    >
      {problem ? (
        <p role="alert" className="rounded-2xl bg-danger/10 px-4 py-3 text-sm font-medium text-danger">
          {problem}
        </p>
      ) : !data ? (
        <Spinner label="Checking your upcoming cleanings" />
      ) : (
        <div className="space-y-4">
          <p className="flex items-start gap-2 rounded-2xl bg-danger/10 px-4 py-3 text-sm">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-danger" />
            <span>
              Your {freq} service will be <strong>permanently stopped</strong>. No new cleanings will be booked, and every upcoming cleaning below will be cancelled. Completed cleanings ({data.completed}) and your history are kept.
            </span>
          </p>
          {data.rows.length === 0 ? (
            <p className="rounded-2xl bg-cream-2 px-4 py-3 text-sm">You have no upcoming cleanings in this plan — only the plan itself will be stopped.</p>
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-line">
              <table className="w-full min-w-[520px] text-sm">
                <thead className="bg-cream-2 text-left text-xs text-muted uppercase">
                  <tr>
                    <th className="px-3 py-2">Date</th>
                    <th className="px-3 py-2">Payment</th>
                    <th className="px-3 py-2 text-right">Refund</th>
                    <th className="px-3 py-2 text-right">Fee</th>
                    <th className="px-3 py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {data.rows.map((r) => (
                    <tr key={r.ref}>
                      <td className="px-3 py-2">
                        <span className="font-semibold">{formatDate(r.date, { weekday: "short", day: "numeric", month: "short" })}</span>
                        <span className="block text-xs text-muted">
                          {r.time} · {pence(r.pricePence)}
                        </span>
                      </td>
                      <td className="px-3 py-2">{r.paymentStatus === "paid" ? `Paid ${pence(r.chargedPence)}` : r.paymentStatus === "failed" ? "Payment failed" : "Not charged"}</td>
                      <td className="px-3 py-2 text-right">{r.chargedPence > 0 ? `${pence(r.refundPence)} (${r.pct}%)` : "—"}</td>
                      <td className="px-3 py-2 text-right">{r.feePence ? pence(r.feePence) : "£0.00"}</td>
                      <td className="px-3 py-2 text-ink-soft">Will be cancelled</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <dl className="grid gap-2 rounded-2xl bg-cream-2 p-4 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-ink-soft">Cleanings cancelled</dt>
              <dd className="text-lg font-extrabold">{data.rows.length}</dd>
            </div>
            <div>
              <dt className="text-ink-soft">Refunds due</dt>
              <dd className="text-lg font-extrabold">{pence(data.totals.refundPence)}</dd>
            </div>
            <div>
              <dt className="text-ink-soft">Cancellation fees</dt>
              <dd className="text-lg font-extrabold">{pence(data.totals.feePence)}</dd>
            </div>
          </dl>
          <p className="text-xs text-muted">Each cleaning is worked out on its own using our policy: more than 24h before — free/100%; 24h to 4h — 50%; under 4h — no refund. Cleanings that haven&apos;t been charged yet are simply cancelled and never charged.</p>
          <Textarea label="Reason" optional name="plan-cancel-reason" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Let us know why (optional)" className="min-h-16" />
          <label className="flex cursor-pointer items-start gap-3 text-sm">
            <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} className="mt-0.5 size-4 accent-[var(--color-danger)]" />
            <span>I understand my {freq} cleaning will stop permanently and {data.rows.length} upcoming cleaning(s) will be cancelled.</span>
          </label>
        </div>
      )}
    </Modal>
  );
}

/** "My regular cleaning": the customer's weekly / fortnightly plans with their actions */
export function RegularPlans({ mine, focus, onFocus, onCancelPlan, refresh = 0 }: { mine: Booking[]; focus: string | null; onFocus: (id: string | null, hint?: string) => void; onCancelPlan: (id: string) => void; refresh?: number }) {
  const [plans, setPlans] = useState<BookingSeries[] | null>(null);
  const pros = useStore("pros");
  const version = mine.filter((b) => b.series).map((b) => `${b.ref}${b.status}`).join("|");

  useEffect(() => {
    let live = true;
    mySeriesAction().then((list) => live && setPlans(list));
    return () => {
      live = false;
    };
  }, [version, refresh]);

  const shown = (plans ?? []).filter((p) => mine.some((b) => b.series?.id === p.id)).sort((a, b) => Number(b.active) - Number(a.active));
  // 2–3 times a week: the linked day plans are shown together as one plan (key = group id)
  const groups = [...shown.reduce((m, p) => m.set(p.groupId ?? p.id, [...(m.get(p.groupId ?? p.id) ?? []), p]), new Map<string, BookingSeries[]>())].map(([key, days]) => ({
    key,
    days: days.sort((a, b) => ((new Date(`${a.anchorDate}T12:00:00Z`).getUTCDay() + 6) % 7) - ((new Date(`${b.anchorDate}T12:00:00Z`).getUTCDay() + 6) % 7) || a.time.localeCompare(b.time)),
  }));
  if (!groups.length) return null;

  return (
    <section className="mb-6 space-y-3">
      <h3 className="flex items-center gap-2 font-extrabold">
        <Repeat className="size-4 text-brand" /> My regular cleaning
      </h3>
      {groups.map(({ key, days }) => {
        const p = days[0];
        const active = days.some((d) => d.active);
        const visits = mine.filter((b) => days.some((d) => d.id === b.series?.id));
        const upcoming = visits.filter(isUpcoming).sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`));
        const next = upcoming[0];
        const partner = pros.find((x) => x.id === (next?.proId ?? p.proId));
        const when = days.map((d) => `${formatDate(d.anchorDate, { weekday: "long" })} at ${d.time}`);
        const freq = planName(p);
        return (
          <div key={key} className={cn("rounded-2xl border p-4", active ? "border-line bg-white" : "border-dashed border-line bg-cream-2/60")}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="font-bold">
                  {freq} · {p.template.serviceName}
                </p>
                <p className="text-sm text-ink-soft">
                  {p.frequency === "weekly" ? "Every" : p.frequency === "fortnightly" ? "Every other" : "Every 4th"} {when.length > 1 ? `${when.slice(0, -1).join(", ")} and ${when[when.length - 1]}` : when[0]}
                  {partner ? ` · with ${partner.name}` : ""}
                </p>
                {active ? (
                  <p className="mt-1 text-xs text-muted">{next ? `Next: ${formatDate(next.date, { weekday: "short", day: "numeric", month: "short" })} at ${next.time} · ${upcoming.length} upcoming` : "No upcoming cleanings right now"}</p>
                ) : (
                  <p className="mt-1 text-xs text-muted">Cancelled{p.endedAt ? ` on ${formatDateTime(p.endedAt)}` : ""}. No new cleanings are booked.</p>
                )}
              </div>
              <Badge tone={active ? "success" : "neutral"}>{active ? "Active" : "Cancelled"}</Badge>
            </div>
            {active && (
              <div className="mt-3 flex flex-wrap gap-2">
                <Button size="sm" variant={focus === key ? "dark" : "soft"} onClick={() => onFocus(focus === key ? null : key)}>
                  {focus === key ? "Show all bookings" : "Manage schedule"}
                </Button>
                <Button size="sm" variant="ghost" icon={<CalendarClock className="size-4" />} onClick={() => onFocus(key, "Choose the cleaning you want to reschedule below.")}>
                  Reschedule a cleaning
                </Button>
                <Button size="sm" variant="ghost" icon={<CalendarX className="size-4" />} onClick={() => onFocus(key, "Choose the cleaning you want to cancel below — only that one is cancelled.")}>
                  Cancel a cleaning
                </Button>
                <Button size="sm" variant="ghost" className="ml-auto text-danger" icon={<XCircle className="size-4" />} onClick={() => onCancelPlan(p.id)}>
                  Cancel entire service
                </Button>
              </div>
            )}
          </div>
        );
      })}
    </section>
  );
}
