"use client";

import { Elements, PaymentElement, useElements, useStripe } from "@stripe/react-stripe-js";
import type { StripeElementsOptions } from "@stripe/stripe-js";
import { AlertTriangle, CreditCard, Loader2, Lock, Receipt, ShieldCheck } from "lucide-react";
import { useEffect, useImperativeHandle, useState, type Ref } from "react";
import type { Booking } from "@/types";
import { Button } from "@/components/common/Button";
import { Modal } from "@/components/common/Modal";
import { useToast } from "@/components/common/Toast";
import { myCardAction, myPaymentsAction, payNowFinishAction, payNowStartAction, saveCardAction, startCardSetupAction, type PaymentRecord } from "@/lib/actions/payments";
import { CHARGE_BEFORE_HOURS, hoursUntil, isUnpaid, londonTime, PAY_CUTOFF_HOURS } from "@/lib/policy";
import type { CardInfo } from "@/lib/payments-server";
import { getStripe } from "@/lib/stripe-client";
import { upsertLocal } from "@/lib/storage";
import { formatDate, formatDateTime, gbp2 } from "@/lib/utils";

/** Apple Pay (Apple devices) and Google Pay (Android / Chrome) show only where the customer has them set up. Link stays off. */
const WALLETS = { applePay: "auto", googlePay: "auto", link: "never" } as const;

/** A repeat plan, so the Apple Pay sheet says e.g. "£52.50 every 7 days" and the saved payment keeps working */
export type RepeatInfo = { label: string; amountPence: number; every: "weekly" | "fortnightly" | "monthly" };
function applePayRepeat(r?: RepeatInfo) {
  if (!r || typeof window === "undefined") return undefined;
  const unit = r.every === "monthly" ? ("month" as const) : ("day" as const);
  const count = r.every === "monthly" ? 1 : r.every === "fortnightly" ? 14 : 7;
  return {
    recurringPaymentRequest: {
      paymentDescription: r.label,
      managementURL: `${window.location.origin}/account`,
      regularBilling: { label: r.label, amount: r.amountPence, recurringPaymentIntervalUnit: unit, recurringPaymentIntervalCount: count },
    },
  };
}

const appearance: StripeElementsOptions["appearance"] = {
  theme: "stripe",
  variables: { colorPrimary: "#f2602b", colorText: "#2a2725", borderRadius: "14px", fontFamily: "inherit", fontSizeBase: "16px" },
};

/* ---------------- Saved card ---------------- */

/** The signed-in customer's saved card. `on` is false while Stripe isn't connected (the site then works without cards).
 *  `who` (the customer id) re-loads it after signing in. */
export function useMyCard(who?: string) {
  const [state, setState] = useState<{ loading: boolean; on: boolean; card: CardInfo | null }>({ loading: true, on: false, card: null });
  useEffect(() => {
    let live = true;
    myCardAction()
      .catch(() => null)
      .then((r) => live && setState(r?.ok ? { loading: false, on: r.on, card: r.card } : { loading: false, on: !!getStripe(), card: null }));
    return () => {
      live = false;
    };
  }, [who]);
  return { ...state, setCard: (card: CardInfo) => setState((s) => ({ ...s, card })) };
}

export function CardLine({ card }: { card: CardInfo }) {
  return (
    <span className="flex items-center gap-3">
      <span className="grid h-9 w-12 place-items-center rounded-lg bg-ink text-[11px] font-black text-white italic">{card.brand === "visa" ? "VISA" : card.brand === "mastercard" ? "MC" : card.brand === "amex" ? "AMEX" : <CreditCard className="size-4" />}</span>
      <span>
        <span className="block font-semibold">{card.label}</span>
        <span className="text-sm text-muted">
          Expires {String(card.expMonth).padStart(2, "0")}/{String(card.expYear).slice(-2)}
        </span>
      </span>
    </span>
  );
}

/* ---------------- Card form (saves a card, charges nothing) ---------------- */

export type CardFormHandle = {
  /** Checks the card with the bank (may show a bank pop-up) and returns the SetupIntent id for the server */
  confirm: () => Promise<string>;
};

export function CardForm({ ref }: { ref?: Ref<CardFormHandle> }) {
  const stripe = getStripe();
  if (!stripe) return <p className="text-sm text-danger">Card payments aren&apos;t available right now.</p>;
  return (
    <Elements stripe={stripe} options={{ mode: "setup", currency: "gbp", allowedPaymentMethodTypes: ["card"], appearance }}>
      <CardFields ref={ref} />
    </Elements>
  );
}

function CardFields({ ref }: { ref?: Ref<CardFormHandle> }) {
  const stripe = useStripe();
  const elements = useElements();
  useImperativeHandle(
    ref,
    () => ({
      confirm: async () => {
        if (!stripe || !elements) throw new Error("The card form is still loading. Please try again.");
        const { error: invalid } = await elements.submit();
        if (invalid) throw new Error(invalid.message ?? "Please check your card details.");
        const start = await startCardSetupAction();
        if (!start.ok) throw new Error(start.error);
        const { error, setupIntent } = await stripe.confirmSetup({ elements, clientSecret: start.clientSecret, redirect: "if_required", confirmParams: { return_url: window.location.href } });
        if (error) throw new Error(error.message ?? "Your card couldn't be saved.");
        if (setupIntent?.status !== "succeeded") throw new Error("Your card wasn't confirmed. Please try again.");
        return setupIntent.id;
      },
    }),
    [stripe, elements],
  );
  return (
    <div>
      <PaymentElement options={{ layout: "tabs", wallets: WALLETS, defaultValues: { billingDetails: { address: { country: "GB" } } } }} />
      <p className="mt-3 flex items-center gap-2 text-xs text-muted">
        <Lock className="size-3.5" /> Secured by Stripe. Ginnara never sees or stores your full card number.
      </p>
    </div>
  );
}

/** Add or replace the saved card (used for all upcoming cleanings) */
export function AddCardModal({ open, onClose, onSaved, replacing }: { open: boolean; onClose: () => void; onSaved: (card: CardInfo) => void; replacing?: boolean }) {
  const [form, setForm] = useState<CardFormHandle | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { success } = useToast();
  const save = async () => {
    if (!form) return;
    setBusy(true);
    setError("");
    try {
      const seti = await form.confirm();
      const r = await saveCardAction(seti);
      if (!r.ok) throw new Error(r.error);
      success("Card saved", `${r.card.label} will be used for your upcoming cleanings.`);
      onSaved(r.card);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Your card couldn't be saved.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open={open}
      onClose={() => !busy && onClose()}
      title={replacing ? "Change your card" : "Add a card"}
      description="Nothing is charged now. Each cleaning is charged 24 hours before it starts."
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={save} loading={busy}>
            Save card
          </Button>
        </>
      }
    >
      {open && <CardForm ref={setForm} />}
      {error && (
        <p role="alert" className="mt-4 rounded-2xl bg-danger/10 px-4 py-3 text-sm font-medium text-danger">
          {error}
        </p>
      )}
    </Modal>
  );
}

/** My account: the saved card */
export function PaymentCardPanel() {
  const { loading, on, card, setCard } = useMyCard();
  const [open, setOpen] = useState(false);
  if (!loading && !on) return null;
  return (
    <section className="min-w-0 rounded-3xl bg-white p-5 shadow-soft ring-1 ring-line/60 sm:p-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-lg font-extrabold">Payment card</h2>
        {!loading && (
          <Button size="sm" variant={card ? "soft" : "primary"} icon={<CreditCard className="size-4" />} onClick={() => setOpen(true)}>
            {card ? "Change card" : "Add a card"}
          </Button>
        )}
      </div>
      {loading ? <Loader2 className="size-5 animate-spin text-muted" /> : card ? <CardLine card={card} /> : <p className="text-sm text-ink-soft">No card saved yet. Add one so we can take payment for your cleanings.</p>}
      <p className="mt-4 flex items-start gap-2 text-sm text-ink-soft">
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-success" /> Each cleaning is charged to this card 24 hours before it starts. A new card is used for all your upcoming cleanings.
      </p>
      <AddCardModal open={open} onClose={() => setOpen(false)} onSaved={setCard} replacing={!!card} />
    </section>
  );
}

/* ---------------- Pay now (after a failed charge) ---------------- */

/** What the customer still owes on a booking whose card charge failed (0 = nothing) */
export function amountDue(b: Booking) {
  if (b.billing !== "stripe" || !isUnpaid(b.paymentStatus)) return 0;
  if (b.status === "cancelled") return b.refund?.feePence ?? 0;
  // A visit can be paid until the 4-hour cutoff; after that it's cancelled automatically
  if ((b.status !== "pending" && b.status !== "confirmed") || hoursUntil(b) <= PAY_CUTOFF_HOURS) return 0;
  return Math.round(b.pricing.total * 100);
}

const shortWhen = (d: Date) => d.toLocaleString("en-GB", { timeZone: "Europe/London", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** One line about a booking's payment for the customer, e.g. "Paid · Visa •••• 4242" or "Charged automatically Sun 7 Dec, 10:00" */
export function paymentLine(b: Booking): { text: string; tone: "ok" | "wait" | "bad" | "muted" } | null {
  if (b.billing !== "stripe") return null;
  const start = londonTime(b.date, b.time).getTime();
  switch (b.paymentStatus ?? "authorised") {
    case "paid":
      return { text: `Paid${b.payment?.chargedAt ? ` ${formatDate(b.payment.chargedAt.slice(0, 10), { day: "numeric", month: "short" })}` : ""}${b.card ? ` · ${b.card}` : ""}`, tone: "ok" };
    case "processing":
      return { text: "Taking payment…", tone: "wait" };
    case "authorised":
      if (b.status === "cancelled") return { text: "Not charged", tone: "muted" };
      return b.cardMissing ? { text: "No card yet — add one in Personal info", tone: "bad" } : { text: `Charged automatically ${shortWhen(new Date(start - CHARGE_BEFORE_HOURS * 3_600_000))}${b.card ? ` · ${b.card}` : ""}`, tone: "wait" };
    case "failed":
    case "requires_action":
      if (b.status === "cancelled") return { text: "Cancellation fee not paid", tone: "bad" };
      return { text: `${b.paymentStatus === "requires_action" ? "Please confirm your payment" : "Payment failed"} — pay by ${shortWhen(new Date(start - PAY_CUTOFF_HOURS * 3_600_000))}`, tone: "bad" };
    case "expired":
      return { text: "Not paid — cancelled", tone: "muted" };
    case "refunded":
      return { text: "Refunded", tone: "muted" };
    case "partially_refunded":
      return { text: "Part refunded", tone: "muted" };
    default:
      return { text: "Not charged", tone: "muted" };
  }
}

export function PaymentLine({ booking }: { booking: Booking }) {
  const l = paymentLine(booking);
  if (!l) return null;
  return <p className={l.tone === "ok" ? "mt-1 text-xs font-semibold text-success" : l.tone === "bad" ? "mt-1 text-xs font-semibold text-danger" : l.tone === "wait" ? "mt-1 text-xs text-ink-soft" : "mt-1 text-xs text-muted"}>{l.text}</p>;
}

/** Red box on a booking: the payment failed, with a Pay now button */
export function PaymentDue({ booking, className }: { booking: Booking; className?: string }) {
  const [open, setOpen] = useState(false);
  const due = amountDue(booking);
  if (!due) return null;
  const confirm = booking.paymentStatus === "requires_action" || booking.payment?.needsAction;
  return (
    <div className={className}>
      <div className="flex flex-col gap-3 rounded-2xl bg-danger/10 p-4 sm:flex-row sm:items-center sm:justify-between">
        <p className="flex items-start gap-2 text-sm text-danger">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <span>
            <strong>{confirm ? "Your bank asked you to confirm a payment." : "We couldn't take a payment."}</strong>
            {booking.status !== "cancelled" && ` Please pay by ${shortWhen(new Date(londonTime(booking.date, booking.time).getTime() - PAY_CUTOFF_HOURS * 3_600_000))} or this cleaning will be cancelled.`} {booking.serviceName}, {formatDate(booking.date, { weekday: "short", day: "numeric", month: "short" })} at {booking.time}. {booking.status === "cancelled" ? "Cancellation fee" : "Amount"}: {gbp2(due / 100)}
            {!confirm && booking.payment?.failureReason ? ` · ${booking.payment.failureReason}` : ""}
          </span>
        </p>
        <Button size="sm" variant="danger" onClick={() => setOpen(true)}>
          Pay now
        </Button>
      </div>
      {open && <PayNowModal booking={booking} amountPence={due} onClose={() => setOpen(false)} />}
    </div>
  );
}

function PayNowModal({ booking, amountPence, onClose }: { booking: Booking; amountPence: number; onClose: () => void }) {
  const stripe = getStripe();
  return (
    <Modal open onClose={onClose} title={`Pay ${gbp2(amountPence / 100)}`} description={`${booking.serviceName} · ${booking.ref}. You can use the same card or a different one — it will be saved for your next cleanings.`}>
      {stripe ? (
        <Elements stripe={stripe} options={{ mode: "payment", amount: amountPence, currency: "gbp", allowedPaymentMethodTypes: ["card"], setupFutureUsage: "off_session", appearance }}>
          <PayNowFields booking={booking} amountPence={amountPence} onClose={onClose} />
        </Elements>
      ) : (
        <p className="text-sm text-danger">Card payments aren&apos;t available right now.</p>
      )}
    </Modal>
  );
}

function PayNowFields({ booking, amountPence, onClose }: { booking: Booking; amountPence: number; onClose: () => void }) {
  const stripe = useStripe();
  const elements = useElements();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { success } = useToast();
  const pay = async () => {
    if (!stripe || !elements) return;
    setBusy(true);
    setError("");
    try {
      const { error: invalid } = await elements.submit();
      if (invalid) throw new Error(invalid.message ?? "Please check your card details.");
      const start = await payNowStartAction(booking.ref);
      if (!start.ok) throw new Error(start.error);
      const { error: failed, paymentIntent } = await stripe.confirmPayment({ elements, clientSecret: start.clientSecret, redirect: "if_required", confirmParams: { return_url: window.location.href } });
      if (failed) throw new Error(failed.message ?? "The payment didn't go through.");
      const done = await payNowFinishAction(booking.ref, paymentIntent!.id);
      if (!done.ok) throw new Error(done.error);
      upsertLocal("bookings", done.booking);
      success("Payment received", `Thank you — ${gbp2(amountPence / 100)} paid.`);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The payment didn't go through.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div>
      <PaymentElement options={{ layout: "tabs", wallets: WALLETS, defaultValues: { billingDetails: { address: { country: "GB" } } } }} />
      {error && (
        <p role="alert" className="mt-4 rounded-2xl bg-danger/10 px-4 py-3 text-sm font-medium text-danger">
          {error}
        </p>
      )}
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button onClick={pay} loading={busy} icon={<Lock className="size-4" />}>
          Pay {gbp2(amountPence / 100)}
        </Button>
      </div>
    </div>
  );
}

/* ---------------- Checkout: pay the first cleaning ---------------- */

export type CheckoutPayHandle = {
  /** Check the card details (before the payment is created) */
  check: () => Promise<void>;
  /** Confirm the payment with Stripe (may show a bank pop-up); returns the PaymentIntent id */
  pay: (clientSecret: string, amountPence: number) => Promise<string>;
};

/** Card form for paying at checkout. The card is saved for later cleanings (setup_future_usage). */
export function CheckoutCardForm({ ref, amountPence, repeat }: { ref?: Ref<CheckoutPayHandle>; amountPence: number; repeat?: RepeatInfo }) {
  const stripe = getStripe();
  if (!stripe) return <p className="text-sm text-danger">Card payments aren&apos;t available right now.</p>;
  return (
    <Elements stripe={stripe} options={{ mode: "payment", amount: Math.max(30, amountPence), currency: "gbp", allowedPaymentMethodTypes: ["card"], setupFutureUsage: "off_session", appearance }}>
      <CheckoutFields ref={ref} repeat={repeat} />
    </Elements>
  );
}

function CheckoutFields({ ref, repeat }: { ref?: Ref<CheckoutPayHandle>; repeat?: RepeatInfo }) {
  const stripe = useStripe();
  const elements = useElements();
  useImperativeHandle(
    ref,
    () => ({
      check: async () => {
        if (!stripe || !elements) throw new Error("The card form is still loading. Please try again.");
        const { error } = await elements.submit();
        if (error) throw new Error(error.message ?? "Please check your card details.");
      },
      pay: async (clientSecret, amountPence) => {
        if (!stripe || !elements) throw new Error("The card form is still loading. Please try again.");
        elements.update({ amount: amountPence });
        const { error: invalid } = await elements.submit();
        if (invalid) throw new Error(invalid.message ?? "Please check your card details.");
        const { error, paymentIntent } = await stripe.confirmPayment({ elements, clientSecret, redirect: "if_required", confirmParams: { return_url: window.location.href } });
        if (error) throw new Error(error.message ?? "Your payment didn't go through.");
        if (paymentIntent?.status !== "succeeded" && paymentIntent?.status !== "processing") throw new Error("Your payment wasn't completed. Please try again.");
        return paymentIntent.id;
      },
    }),
    [stripe, elements],
  );
  return (
    <div>
      <PaymentElement options={{ layout: "tabs", wallets: WALLETS, applePay: applePayRepeat(repeat), defaultValues: { billingDetails: { address: { country: "GB" } } } }} />
      <p className="mt-3 flex items-center gap-2 text-xs text-muted">
        <Lock className="size-3.5" /> Secured by Stripe. Ginnara never sees or stores your full card number.
      </p>
    </div>
  );
}

/** Pay at checkout with the card already saved (the bank may still ask the customer to confirm) */
export async function payWithSavedCard(clientSecret: string) {
  const stripe = await getStripe();
  if (!stripe) throw new Error("Card payments aren't available right now.");
  const { error, paymentIntent } = await stripe.confirmCardPayment(clientSecret);
  if (error) throw new Error(error.message ?? "Your payment didn't go through.");
  if (paymentIntent?.status !== "succeeded" && paymentIntent?.status !== "processing") throw new Error("Your payment wasn't completed. Please try again.");
  return paymentIntent.id;
}

/* ---------------- Payment history (My account) ---------------- */

const HISTORY_STATUS: Record<string, { label: string; tone: string }> = {
  succeeded: { label: "Paid", tone: "text-success" },
  processing: { label: "Processing", tone: "text-ink-soft" },
  failed: { label: "Failed", tone: "text-danger" },
  requires_action: { label: "Needs your confirmation", tone: "text-danger" },
  refunded: { label: "Refunded", tone: "text-ink-soft" },
  partially_refunded: { label: "Part refunded", tone: "text-ink-soft" },
  canceled: { label: "Cancelled", tone: "text-muted" },
};
const HISTORY_KIND: Record<string, string> = { initial: "First payment", recurring: "Automatic payment", pay_now: "Paid by you", fee: "Cancellation fee" };

export function PaymentHistory() {
  const [rows, setRows] = useState<PaymentRecord[] | null>(null);
  useEffect(() => {
    let live = true;
    myPaymentsAction()
      .catch(() => null)
      .then((r) => live && setRows(r?.ok ? r.payments : []));
    return () => {
      live = false;
    };
  }, []);
  if (!getStripe()) return null;
  return (
    <section className="min-w-0 rounded-3xl bg-white p-5 shadow-soft ring-1 ring-line/60 sm:p-6">
      <h2 className="mb-4 font-display text-lg font-extrabold">Payment history</h2>
      {rows === null ? (
        <Loader2 className="size-5 animate-spin text-muted" />
      ) : rows.length === 0 ? (
        <p className="text-sm text-ink-soft">No payments yet.</p>
      ) : (
        <ul className="divide-y divide-line">
          {rows.map((r) => {
            const st = HISTORY_STATUS[r.status] ?? { label: r.status, tone: "text-ink-soft" };
            return (
              <li key={r.id} className="flex items-start justify-between gap-4 py-3 text-sm">
                <span className="flex items-start gap-3">
                  <Receipt className="mt-0.5 size-4 shrink-0 text-muted" />
                  <span>
                    <span className="block font-semibold">
                      {HISTORY_KIND[r.kind] ?? "Payment"}
                      {r.bookingRef ? ` · ${r.bookingRef}` : ""}
                    </span>
                    <span className="text-xs text-muted">
                      {formatDateTime(r.paidAt ?? r.createdAt)}
                      {r.card ? ` · ${r.card}` : ""}
                    </span>
                    {r.failure && r.status !== "succeeded" && <span className="block text-xs text-danger">{r.failure}</span>}
                  </span>
                </span>
                <span className="shrink-0 text-right">
                  <span className="block font-semibold">{gbp2(r.amountPence / 100)}</span>
                  <span className={`text-xs font-semibold ${st.tone}`}>{st.label}</span>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
