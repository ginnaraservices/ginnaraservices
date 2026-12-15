"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { submitReviewAction } from "@/lib/actions/public";
import { CalendarClock, CalendarDays, CalendarX, CheckCircle2, Home, LayoutDashboard, LogOut, MapPin, Pencil, Plus, Settings, Sparkles, Star, Trash2, User, Wallet } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import type { Address, Booking } from "@/types";
import { Button, LinkButton } from "@/components/common/Button";
import { Input, Select, Textarea, Toggle } from "@/components/common/Field";
import { PasswordInput } from "@/components/common/PasswordInput";
import { ConfirmDialog, Modal } from "@/components/common/Modal";
import { useToast } from "@/components/common/Toast";
import { Badge, EmptyState, PillTabs, Spinner, StatusBadge } from "@/components/common/ui";
import { BookingDetails } from "@/components/booking/BookingDetails";
import { BookingHistory } from "@/components/booking/BookingHistory";
import { CancelModal, cancelSummary, PlanCancelModal, RegularPlans } from "./Cancellation";
import { changeHoursAction, finishHoursAction, quoteHoursAction, topUpMySeriesAction } from "@/lib/actions/bookings";
import { FREQ_NAME, seriesLabel } from "@/lib/series";
import { londonTime } from "@/lib/policy";
import { BookingCalendar, TimeGrid } from "@/components/booking/flow/ui";
import { StatCard, Panel } from "./DashboardShell";
import { amountDue, PaymentCardPanel, PaymentDue, PaymentHistory, PaymentLine, payWithSavedCard } from "@/components/payments/Card";
import { useCurrentCustomer, useHydrated, useStore } from "@/hooks/useStore";
import { logoutCustomer, updatePassword, verifyPassword } from "@/lib/auth";
import { deleteMyAccountAction } from "@/lib/actions/auth";
import { canReschedule, isUpcoming, POLICY, POLICY_LINES, rescheduleBooking } from "@/lib/bookings";
import { patch, upsertLocal } from "@/lib/storage";
import { addressSchema, nameField, passwordField, phoneField, type AddressValues } from "@/lib/validation";
import { cn, formatDate, gbp2, initials, uid } from "@/lib/utils";
import { bookingHref } from "@/lib/routes";

type Tab = "overview" | "bookings" | "addresses" | "profile" | "settings";
/** Set when the user deliberately signs out / deletes, so the auth guard doesn't bounce them to /login */
const leaving = { current: false };
const TABS: { key: Tab; label: string; icon: typeof Home }[] = [
  { key: "overview", label: "Overview", icon: LayoutDashboard },
  { key: "bookings", label: "My bookings", icon: CalendarDays },
  { key: "addresses", label: "Saved addresses", icon: MapPin },
  { key: "profile", label: "Personal info", icon: User },
  { key: "settings", label: "Settings", icon: Settings },
];

export function AccountDashboard() {
  const hydrated = useHydrated();
  const customer = useCurrentCustomer();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const tab = (TABS.some((t) => t.key === params.get("tab")) ? params.get("tab") : "overview") as Tab;
  const { info } = useToast();

  useEffect(() => {
    if (customer) leaving.current = false;
    if (hydrated && !customer && !leaving.current) router.replace(`/login?next=${encodeURIComponent("/account")}`);
  }, [hydrated, customer, router]);

  // Repeat bookings: create the next visits that are now within the booking horizon
  const customerId = customer?.id;
  useEffect(() => {
    if (customerId) void topUpMySeriesAction();
  }, [customerId]);

  if (!hydrated || !customer) return <Spinner label="Checking your session" />;

  const setTab = (t: Tab) => router.replace(`${pathname}?tab=${t}`, { scroll: false });

  return (
    <div className="bg-cream-2">
      <div className="container-site py-8 lg:py-12">
        <div className="mb-8 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <span className="grid size-14 place-items-center rounded-full bg-ink font-display text-xl font-extrabold text-white">{initials(customer.name)}</span>
            <div>
              <p className="text-sm text-muted">My account</p>
              <h1 className="text-3xl font-extrabold">Hi, {customer.name.split(" ")[0]} 👋</h1>
            </div>
          </div>
          <LinkButton href="/booking" icon={<Plus className="size-4" />}>
            New booking
          </LinkButton>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[250px_1fr]">
          <aside className="min-w-0">
            <nav className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 lg:mx-0 lg:flex-col lg:gap-1 lg:overflow-visible lg:rounded-3xl lg:bg-white lg:p-3 lg:shadow-soft">
              {TABS.map((t) => (
                <button
                  key={t.key}
                  onClick={() => setTab(t.key)}
                  aria-current={tab === t.key ? "page" : undefined}
                  className={cn("flex shrink-0 items-center gap-3 rounded-full px-4 py-2.5 text-sm font-semibold transition lg:rounded-2xl lg:py-3", tab === t.key ? "bg-ink text-white" : "bg-white text-ink-soft hover:bg-cream lg:bg-transparent")}
                >
                  <t.icon className="size-4" /> {t.label}
                </button>
              ))}
              <button
                onClick={() => {
                  leaving.current = true;
                  logoutCustomer();
                  info("Signed out");
                  router.push("/");
                }}
                className="flex shrink-0 items-center gap-3 rounded-full bg-white px-4 py-2.5 text-sm font-semibold text-danger hover:bg-danger/5 lg:rounded-2xl lg:bg-transparent lg:py-3"
              >
                <LogOut className="size-4" /> Sign out
              </button>
            </nav>
          </aside>
          <div className="min-w-0">
            {tab === "overview" && <Overview onTab={setTab} />}
            {tab === "bookings" && <Bookings initialRef={params.get("booking")} />}
            {tab === "addresses" && <Addresses />}
            {tab === "profile" && <Profile />}
            {tab === "settings" && <SettingsTab />}
          </div>
        </div>
      </div>
    </div>
  );
}

function useMyBookings() {
  const customer = useCurrentCustomer();
  const bookings = useStore("bookings");
  if (!customer) return [];
  return bookings.filter((b) => b.customerId === customer.id || b.customer.email.toLowerCase() === customer.email.toLowerCase());
}

function Overview({ onTab }: { onTab: (t: Tab) => void }) {
  const mine = useMyBookings();
  const customer = useCurrentCustomer()!;
  const upcoming = mine.filter(isUpcoming).sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`));
  const completed = mine.filter((b) => b.status === "completed");
  const spent = completed.reduce((s, b) => s + b.pricing.total, 0);
  const next = upcoming[0];
  return (
    <div className="space-y-6">
      {mine.filter((b) => amountDue(b) > 0).map((b) => (
        <PaymentDue key={b.ref} booking={b} />
      ))}
      <dl className="grid grid-cols-3 divide-x divide-line rounded-3xl bg-white py-4 text-center shadow-soft ring-1 ring-line/60 sm:hidden">
        {[
          ["Upcoming", upcoming.length],
          ["Completed", completed.length],
          ["Total spent", gbp2(spent)],
        ].map(([label, value]) => (
          <div key={label} className="flex flex-col-reverse px-1">
            <dt className="text-xs text-ink-soft">{label}</dt>
            <dd className="font-display text-xl font-extrabold">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="hidden gap-4 sm:grid sm:grid-cols-3">
        <StatCard label="Upcoming cleans" value={upcoming.length} icon={CalendarDays} />
        <StatCard label="Completed cleans" value={completed.length} icon={CheckCircle2} tone="mint" />
        <StatCard label="Total spent" value={gbp2(spent)} icon={Wallet} tone="sun" hint="Completed bookings only" />
      </div>
      <Panel title="Your next clean" action={<Button variant="soft" size="sm" onClick={() => onTab("bookings")}>All bookings</Button>}>
        {next ? (
          <div className="flex flex-col gap-4 rounded-2xl bg-cream-2 p-5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-xl font-extrabold">{next.serviceName}</p>
              <p className="mt-1 text-ink-soft">
                {formatDate(next.date, { weekday: "long", day: "numeric", month: "long" })} at {next.time} · {next.options.hours}h
              </p>
              <p className="text-sm text-muted">
                {next.address.street}, {next.address.postcode}
              </p>
            </div>
            <div className="flex items-center gap-3">
              <StatusBadge status={next.status} />
              <LinkButton href={`/account?tab=bookings&booking=${next.ref}`} size="sm" variant="dark">
                View details
              </LinkButton>
            </div>
          </div>
        ) : (
          <EmptyState icon={<CalendarDays className="size-6" />} title="No upcoming cleans" description="Book your next clean in under two minutes." action={<LinkButton href="/booking">Book a clean</LinkButton>} />
        )}
      </Panel>
      <div className="grid gap-6 md:grid-cols-2">
        <Panel title="Quick actions">
          <div className="grid gap-2">
            <LinkButton href={bookingHref({ service: "residential-cleaning", postcode: customer.addresses[0]?.postcode })} variant="soft" className="justify-start">
              <Sparkles className="size-4 text-brand" /> Book a residential clean
            </LinkButton>
            <LinkButton href={bookingHref({ service: "deep-cleaning", postcode: customer.addresses[0]?.postcode })} variant="soft" className="justify-start">
              <Sparkles className="size-4 text-brand" /> Book a deep clean
            </LinkButton>
            <Button variant="soft" className="justify-start" onClick={() => onTab("addresses")}>
              <MapPin className="size-4 text-brand" /> Manage addresses
            </Button>
          </div>
        </Panel>
        <Panel title="Recent activity">
          <ul className="space-y-3">
            {[...mine]
              .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
              .slice(0, 4)
              .map((b) => (
                <li key={b.ref} className="flex items-center justify-between gap-3 text-sm">
                  <span className="min-w-0">
                    <span className="block truncate font-semibold">{b.serviceName}</span>
                    <span className="text-muted">{formatDate(b.date)}</span>
                  </span>
                  <StatusBadge status={b.status} />
                </li>
              ))}
            {mine.length === 0 && <li className="text-sm text-muted">Nothing yet.</li>}
          </ul>
        </Panel>
      </div>
    </div>
  );
}

function Bookings({ initialRef }: { initialRef: string | null }) {
  const mine = useMyBookings();
  const [filter, setFilter] = useState<"upcoming" | "past" | "cancelled">("upcoming");
  const [viewRef, setViewRef] = useState<string | null>(initialRef);
  const [cancelRef, setCancelRef] = useState<string | null>(null);
  const [rescheduleRef, setRescheduleRef] = useState<string | null>(null);
  const [planCancel, setPlanCancel] = useState<string | null>(null);
  const [plansVersion, setPlansVersion] = useState(0);
  const [focus, setFocus] = useState<{ id: string; hint?: string } | null>(null);
  const [reviewFor, setReviewFor] = useState<Booking | null>(null);
  const reviews = useStore("reviews");
  const services = useStore("services");

  const lists = {
    upcoming: mine.filter(isUpcoming).sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`)),
    past: mine.filter((b) => b.status === "completed" || (b.status !== "cancelled" && !isUpcoming(b))).sort((a, b) => b.date.localeCompare(a.date)),
    cancelled: mine.filter((b) => b.status === "cancelled").sort((a, b) => b.date.localeCompare(a.date)),
  };
  const list = focus ? lists[filter].filter((b) => b.series?.id === focus.id) : lists[filter];
  const viewing = mine.find((b) => b.ref === viewRef);
  const cancelling = mine.find((b) => b.ref === cancelRef);
  const rescheduling = mine.find((b) => b.ref === rescheduleRef);

  return (
    <Panel>
      <PillTabs
        className="mb-6"
        value={filter}
        onChange={setFilter}
        tabs={[
          { value: "upcoming", label: "Upcoming", count: lists.upcoming.length },
          { value: "past", label: "Previous", count: lists.past.length },
          { value: "cancelled", label: "Cancelled", count: lists.cancelled.length },
        ]}
      />
      {mine.filter((b) => amountDue(b) > 0).map((b) => (
        <PaymentDue key={b.ref} booking={b} className="mb-4" />
      ))}
      <RegularPlans
        mine={mine}
        focus={focus?.id ?? null}
        onFocus={(id, hint) => {
          setFocus(id ? { id, hint } : null);
          if (id) setFilter("upcoming");
        }}
        onCancelPlan={setPlanCancel}
        refresh={plansVersion}
      />
      {focus && (
        <p className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-brand/10 px-4 py-3 text-sm">
          <span className="font-semibold">{focus.hint ?? "Showing only the cleanings of this plan."}</span>
          <button type="button" onClick={() => setFocus(null)} className="font-semibold underline underline-offset-2">
            Show all bookings
          </button>
        </p>
      )}
      {list.length === 0 ? (
        <EmptyState icon={<CalendarX className="size-6" />} title={`No ${filter} bookings`} description={filter === "upcoming" ? "Your next sparkle is just a few taps away." : "Nothing to show here yet."} action={filter === "upcoming" ? <LinkButton href="/booking">Book a clean</LinkButton> : undefined} />
      ) : (
        <ul className="space-y-3">
          {list.map((b) => {
            const reviewed = reviews.some((r) => r.id === `rev-${b.ref}`);
            return (
              <li key={b.ref} className="flex flex-col gap-4 rounded-2xl border border-line p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-4">
                  <div className="grid w-14 shrink-0 place-items-center rounded-2xl bg-cream py-2 text-center">
                    <span className="text-xs font-semibold text-muted uppercase">{formatDate(b.date, { month: "short" })}</span>
                    <span className="font-display text-2xl leading-none font-extrabold">{b.date.slice(8)}</span>
                  </div>
                  <div className="min-w-0">
                    <p className="font-extrabold">{b.serviceName}</p>
                    {b.series && <p className="text-xs font-bold text-brand">{seriesLabel(b)}</p>}
                    <p className="text-sm text-ink-soft">
                      {b.time} · {b.options.hours}h · {gbp2(b.pricing.total)}
                    </p>
                    <p className="truncate text-xs text-muted">
                      {b.ref} · {b.address.postcode}
                    </p>
                    {b.status === "cancelled" && cancelSummary(b) && (
                      <p className="mt-1 text-xs font-semibold text-ink-soft">
                        {cancelSummary(b)}
                        {b.cancellation?.type === "plan" ? " · plan cancelled" : ""}
                        {b.cancellation?.by === "admin" ? " · cancelled by Ginnara" : ""}
                      </p>
                    )}
                    {isUpcoming(b) && !b.proId && <p className="mt-1 text-xs font-semibold text-[#9a6b00]">Waiting for a cleaner — confirmed within 12h of booking</p>}
                    {b.status === "confirmed" && b.proId && <p className="mt-1 text-xs font-semibold text-success">Cleaner confirmed</p>}
                    {b.rescheduledFrom && b.status !== "cancelled" && <p className="mt-1 text-xs text-ink-soft">Rescheduled from {formatDate(b.rescheduledFrom.date, { day: "numeric", month: "short" })} at {b.rescheduledFrom.time}</p>}
                    <PaymentLine booking={b} />
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge status={b.status} />
                  <Button size="sm" variant="soft" onClick={() => setViewRef(b.ref)}>
                    Details
                  </Button>
                  {isUpcoming(b) && (
                    <Button size="sm" variant="ghost" icon={<CalendarClock className="size-4" />} onClick={() => setRescheduleRef(b.ref)}>
                      Reschedule
                    </Button>
                  )}
                  {isUpcoming(b) && (
                    <Button size="sm" variant="ghost" className="text-danger" onClick={() => setCancelRef(b.ref)}>
                      Cancel
                    </Button>
                  )}
                  {b.status === "completed" && !reviewed && (
                    <Button size="sm" variant="ghost" icon={<Star className="size-4" />} onClick={() => setReviewFor(b)}>
                      Review
                    </Button>
                  )}
                  {b.status === "completed" && reviewed && <Badge tone="success">Reviewed</Badge>}
                  {!isUpcoming(b) && (
                    <LinkButton size="sm" variant="dark" href={bookingHref({ service: services.find((s) => s.id === b.serviceId)?.slug, postcode: b.address.postcode })}>
                      Book again
                    </LinkButton>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <Modal open={!!viewing} onClose={() => setViewRef(null)} title="Booking details" size="lg" footer={viewing && isUpcoming(viewing) ? <><Button variant="outline" onClick={() => { setRescheduleRef(viewing.ref); setViewRef(null); }}>Reschedule</Button><Button variant="danger" onClick={() => { setCancelRef(viewing.ref); setViewRef(null); }}>Cancel booking</Button></> : undefined}>
                {viewing && <BookingDetails booking={viewing} compact />}
        {viewing && <div className="mt-5"><BookingHistory bookingRef={viewing.ref} version={`${viewing.date}|${viewing.time}|${viewing.proId ?? ""}`} /></div>}
      </Modal>

      {cancelling && (
        <CancelModal
          booking={cancelling}
          onClose={() => setCancelRef(null)}
          onCancelPlan={(id) => {
            setCancelRef(null);
            setPlanCancel(id);
          }}
        />
      )}
      {planCancel && (
        <PlanCancelModal
          seriesId={planCancel}
          onClose={() => setPlanCancel(null)}
          onDone={() => {
            setPlansVersion((v) => v + 1);
            setFocus(null);
          }}
        />
      )}

      {rescheduling && <RescheduleModal booking={rescheduling} onClose={() => setRescheduleRef(null)} onCancelInstead={() => { setRescheduleRef(null); setCancelRef(rescheduling.ref); }} />}

      <ReviewModal booking={reviewFor} onClose={() => setReviewFor(null)} />
    </Panel>
  );
}

function RescheduleModal({ booking, onClose, onCancelInstead }: { booking: Booking; onClose: () => void; onCancelInstead: () => void }) {
  const { success, info } = useToast();
  const settings = useStore("settings");
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [reason, setReason] = useState("");
  const [scope, setScope] = useState<"one" | "future">("one");
  const [review, setReview] = useState(false);
  const repeat = !!booking.series && booking.series.frequency !== "once";
  const freq = repeat ? FREQ_NAME[booking.series!.frequency as keyof typeof FREQ_NAME].toLowerCase() : "";
  const weekday = (d: string) => formatDate(d, { weekday: "long" });
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const allowed = canReschedule(booking);
  // Hours: customers can keep or ADD hours (never fewer). A paid booking pays only the extra time.
  const service = useStore("services").find((s) => s.id === booking.serviceId);
  const canAddHours = !!service && !service.packages?.length && booking.options.hours < 12;
  const [hours, setHours] = useState(booking.options.hours);
  const [quote, setQuote] = useState<{ newTotal: number; payNowPence: number; paid: boolean; futureTotal?: number } | null>(null);
  const [quoting, setQuoting] = useState(false);
  const moreHours = hours !== booking.options.hours;
  const hourChoices: number[] = [];
  for (let h = booking.options.hours; h <= 12; h += 0.5) hourChoices.push(h);
  const hrs = (h: number) => `${h} ${h === 1 ? "hour" : "hours"}`;
  const askPrice = async (h: number, sc: "one" | "future") => {
    setQuote(null);
    setError("");
    if (h === booking.options.hours) return;
    setQuoting(true);
    const q = await quoteHoursAction(booking.ref, h, repeat ? sc : "one").catch(() => ({ ok: false as const, error: "Please check your connection and try again." }));
    setQuoting(false);
    if (!q.ok) return setError(q.error);
    setQuote(q);
  };
  // Picking the booking's own date and time again is not a move (just adding hours)
  const moving = !!date && !!time && (date !== booking.date || time !== booking.time);
  const deadline = new Date(londonTime(booking.date, booking.time).getTime() - POLICY.rescheduleHours * 3600_000);
  const deadlineText = deadline.toLocaleString("en-GB", { timeZone: "Europe/London", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const phone = settings.whatsappNumber ?? settings.supportPhone;
  const wa = `https://wa.me/${phone.replace(/\D/g, "")}?text=${encodeURIComponent(`Hi, I'd like to change my booking ${booking.ref}.`)}`;
  const long = (d: string) => formatDate(d, { weekday: "long", day: "numeric", month: "long" });

  if (!allowed) {
    return (
      <Modal open onClose={onClose} title="Rescheduling is closed" size="sm" footer={<><Button variant="ghost" onClick={onClose}>Keep booking</Button><Button variant="danger" onClick={onCancelInstead}>Cancel instead</Button></>}>
        <p className="text-[15px] leading-relaxed text-ink-soft">
          Online rescheduling closed on <strong className="text-ink">{deadlineText}</strong>, {POLICY.rescheduleHours} hours before your {booking.serviceName.toLowerCase()} on {formatDate(booking.date)} at {booking.time}.
        </p>
        <div className="mt-4 rounded-2xl bg-cream-2 px-4 py-3 text-sm">
          <p className="font-semibold">Need to change it anyway?</p>
          <p className="mt-1 text-ink-soft">Contact our support team and we&apos;ll do our best to help.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <LinkButton size="sm" href={wa} target="_blank" rel="noreferrer">
              WhatsApp {phone}
            </LinkButton>
            <LinkButton size="sm" variant="outline" href="/contact">
              Contact support
            </LinkButton>
          </div>
        </div>
        <PolicyList className="mt-4" />
      </Modal>
    );
  }

  const confirm = async () => {
    setSaving(true);
    const sc = repeat ? scope : "one";
    let moved: Awaited<ReturnType<typeof rescheduleBooking>> | null = null;
    if (moving) {
      moved = await rescheduleBooking(booking.ref, date, time, reason, sc);
      if (!moved.ok) {
        setSaving(false);
        setReview(false);
        return setError(moved.error);
      }
    }
    if (moreHours) {
      let h = await changeHoursAction(booking.ref, hours, sc).catch(() => ({ ok: false as const, error: "Please check your connection and try again." }));
      if (h.ok && "confirm" in h) {
        // The bank wants the customer to approve the extra-time payment
        try {
          const id = await payWithSavedCard(h.clientSecret);
          h = await finishHoursAction(booking.ref, id);
        } catch (e) {
          h = { ok: false as const, error: e instanceof Error ? e.message : "Your payment didn't go through." };
        }
      }
      if (!h.ok) {
        setSaving(false);
        setReview(false);
        return setError(moved ? `Your booking was moved, but the hours weren't changed: ${h.error}` : h.error);
      }
      if ("bookings" in h) h.bookings.forEach((b) => upsertLocal("bookings", b));
      success(moving ? "Booking rescheduled and updated" : `Booking now ${hrs(hours)}`, h.extraPence ? `You paid ${gbp2(h.extraPence / 100)} for the extra time.` : `New price ${gbp2(h.booking.pricing.total)}.`);
      if (h.partner === "removed") info("Finding your cleaner", "Your previous cleaner isn't free for the longer time. We'll assign another vetted cleaner and you'll see them here.");
      setSaving(false);
      return onClose();
    }
    setSaving(false);
    const r = moved!;
    if (!r.ok) return;
    success(repeat && scope === "future" ? "Repeat booking moved" : "Booking rescheduled", repeat && scope === "future" ? `${r.moved} visits now on ${weekday(date)}s at ${time}, starting ${formatDate(date)}.` : `${formatDate(date)} at ${time}`);
    if (r.partner === "retained") info("Same cleaner", repeat && scope === "future" ? "Your cleaner is free at the new times and stays the same." : "Your cleaner is free at the new time and stays the same.");
    else if (r.partner === "removed") info("Finding your cleaner", "Your previous cleaner isn't free at the new time. We'll assign another vetted cleaner and you'll see them here.");
    onClose();
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={review ? "Confirm changes" : "Reschedule booking"}
      description={`Currently ${formatDate(booking.date)} at ${booking.time} · ${booking.ref}`}
      size="lg"
      footer={
        review ? (
          <>
            <Button variant="ghost" onClick={() => setReview(false)} disabled={saving}>
              Back
            </Button>
            <Button loading={saving} onClick={confirm}>
              {quote && quote.payNowPence > 0 ? `Pay ${gbp2(quote.payNowPence / 100)} and confirm` : "Confirm changes"}
            </Button>
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={onClose}>
              Keep current time
            </Button>
            <Button disabled={!(moving || (moreHours && quote)) || quoting} onClick={() => setReview(true)}>
              Review change
            </Button>
          </>
        )
      }
    >
      {review ? (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-2xl bg-cream-2 px-4 py-3">
              <p className="text-xs font-bold text-muted uppercase">Current</p>
              <p className="mt-1 font-semibold text-ink-soft line-through">{long(booking.date)}</p>
              <p className="text-ink-soft line-through">
                {booking.time} · {booking.options.hours}h
              </p>
            </div>
            <div className="rounded-2xl bg-brand/10 px-4 py-3 ring-2 ring-brand">
              <p className="text-xs font-bold text-brand uppercase">New</p>
              <p className="mt-1 font-semibold">{!moving ? long(booking.date) : repeat && scope === "future" ? `${freq === "weekly" ? "Every" : freq === "every 2 weeks" ? "Every other" : "Every 4th"} ${weekday(date)} from ${formatDate(date, { day: "numeric", month: "long" })}` : long(date)}</p>
              <p>
                {moving ? time : booking.time} · <span className={cn(moreHours && "font-bold text-brand")}>{hours}h</span>
              </p>
            </div>
          </div>
          <ul className="space-y-1.5 text-sm text-ink-soft">
            <li className="flex gap-2">
              <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" />
              {moreHours && quote
                ? quote.payNowPence > 0
                  ? `New price ${gbp2(quote.newTotal)}. You've already paid ${gbp2(booking.pricing.total)}, so you only pay ${gbp2(quote.payNowPence / 100)} for the extra time now, with your saved card${booking.card ? ` (${booking.card})` : ""}.`
                  : `New price ${gbp2(quote.newTotal)} (was ${gbp2(booking.pricing.total)}). Nothing is charged now — it's taken from your card 24 hours before the cleaning, as usual.`
                : `Same service, address and price (${gbp2(booking.pricing.total)}).`}
            </li>
            <li className="flex gap-2">
              <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" />
              {booking.proId ? "If your cleaner is free at the new time they stay the same; otherwise we'll assign another vetted cleaner." : "We'll assign a vetted cleaner for the new time."}
            </li>
            {repeat && (
              <li className="flex gap-2">
                <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" />
                {scope === "future" ? `This visit and all later visits ${moving ? "move" : "change"}; your ${freq} cleaning continues ${moving ? "from the new day and time" : `at ${hrs(hours)}`}.` : `Only this visit ${moving ? "moves" : "changes"}; your other ${freq} visits stay as they are.`}
                {scope === "future" && moreHours && quote?.futureTotal !== undefined && ` Later visits will be ${gbp2(quote.futureTotal)} each.`}
              </li>
            )}
          </ul>
          <Textarea label="Reason for rescheduling" optional name="reschedule-reason" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. I'll be away that day" className="min-h-20" />
        </div>
      ) : (
        <>
          <p className="mb-5 rounded-2xl bg-cream-2 px-4 py-3 text-sm text-ink-soft">
            Free to reschedule until <strong className="text-ink">{deadlineText}</strong> ({POLICY.rescheduleHours} hours before your current start). Pick any time at least {POLICY.minNoticeHours} hours from now. Moving is free; if you add hours, you only pay for the extra time.
          </p>
          {repeat && (
            <>
              <p className="mb-3 font-extrabold">What do you want to move?</p>
              <ScopeChoice
                value={scope}
                onChange={(v) => { setScope(v); askPrice(hours, v); }}
                one={{ title: "Only this visit", text: `Move just ${formatDate(booking.date, { weekday: "short", day: "numeric", month: "short" })}. Your other visits stay the same.` }}
                future={{ title: "This and all future visits", text: `Change the day or time of your ${freq} cleaning from this visit onwards.` }}
              />
              <div className="mb-6" />
            </>
          )}
          {canAddHours && (
            <div className="mb-6">
              <p className="mb-3 font-extrabold">Need more time?</p>
              <Select
                name="reschedule-hours"
                aria-label="Hours"
                value={String(hours)}
                options={hourChoices.map((h) => ({ value: String(h), label: h === booking.options.hours ? `Keep ${hrs(h)}` : `${hrs(h)} (+${h - booking.options.hours}h)` }))}
                onChange={(e) => {
                  const h = Number(e.target.value);
                  setHours(h);
                  askPrice(h, scope);
                }}
              />
              {quoting && <p className="mt-2 text-sm text-muted">Working out the price…</p>}
              {moreHours && quote && (
                <p className="mt-2 rounded-2xl bg-brand/5 px-4 py-3 text-sm">
                  New price <strong>{gbp2(quote.newTotal)}</strong> <span className="text-ink-soft">(was {gbp2(booking.pricing.total)})</span>
                  {quote.payNowPence > 0 ? <> · you pay only <strong>{gbp2(quote.payNowPence / 100)}</strong> for the extra time.</> : <> · charged 24 hours before, as usual.</>}
                </p>
              )}
              <p className="mt-2 text-xs text-muted">To shorten a booking, please contact us.</p>
            </div>
          )}
          <p className="mb-3 font-extrabold">{repeat ? (scope === "future" ? "1. Choose the new first date" : "1. Choose a new date for this visit") : "1. Choose a new date"}{canAddHours && <span className="font-normal text-muted"> — or keep the same date and just add hours</span>}</p>
          <BookingCalendar value={date} onChange={(d) => { setDate(d); setTime(""); setError(""); }} />
          {date && (
            <>
              <p className="mt-6 mb-3 font-extrabold">2. Choose a start time</p>
              <TimeGrid date={date} primary={time} alts={[]} onPick={(t) => { setTime(t === time ? "" : t); setError(""); }} />
            </>
          )}
        </>
      )}
      {error && <p role="alert" className="mt-4 rounded-2xl bg-danger/10 px-4 py-3 text-sm font-medium text-danger">{error}</p>}
    </Modal>
  );
}

/** Two big choices: just this visit, or this and every later visit */
function ScopeChoice({ value, onChange, one, future }: { value: "one" | "future"; onChange: (v: "one" | "future") => void; one: { title: string; text: string }; future: { title: string; text: string } }) {
  return (
    <div role="radiogroup" className="grid gap-2 sm:grid-cols-2">
      {(["one", "future"] as const).map((k) => {
        const o = k === "one" ? one : future;
        return (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={value === k}
            onClick={() => onChange(k)}
            className={cn("rounded-2xl border-2 p-4 text-left transition", value === k ? "border-brand bg-brand/5" : "border-line bg-white hover:border-ink")}
          >
            <span className="flex items-center gap-2 font-bold">
              <span className={cn("grid size-4 place-items-center rounded-full border-2", value === k ? "border-brand" : "border-line")}>{value === k && <span className="size-2 rounded-full bg-brand" />}</span>
              {o.title}
            </span>
            <span className="mt-1 block text-sm text-ink-soft">{o.text}</span>
          </button>
        );
      })}
    </div>
  );
}

export function PolicyList({ className }: { className?: string }) {
  return (
    <ul className={cn("space-y-1.5 text-sm text-ink-soft", className)}>
      {POLICY_LINES.map((l) => (
        <li key={l} className="flex gap-2">
          <span className="mt-2 size-1.5 shrink-0 rounded-full bg-brand" /> {l}
        </li>
      ))}
    </ul>
  );
}

function ReviewModal({ booking, onClose }: { booking: Booking | null; onClose: () => void }) {
  const [rating, setRating] = useState(5);
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const { success } = useToast();
  if (!booking) return null;
  return (
    <Modal
      open
      onClose={onClose}
      title="Rate your clean"
      description={`${booking.serviceName} · ${formatDate(booking.date)}`}
      footer={
        <Button
          onClick={async () => {
            if (title.trim().length < 3 || text.trim().length < 10) return setError("Add a short title and at least 10 characters of feedback.");
            const res = await submitReviewAction({ ref: booking.ref, rating, title, text });
            if (!res.ok) return setError(res.error);
            if (res.review) upsertLocal("reviews", res.review);
            success("Thanks for your review!", "It'll appear once approved by our team.");
            setTitle("");
            setText("");
            setError("");
            onClose();
          }}
        >
          Submit review
        </Button>
      }
    >
      <div className="space-y-5">
        <div className="flex gap-1" role="radiogroup" aria-label="Rating">
          {[1, 2, 3, 4, 5].map((n) => (
            <button key={n} role="radio" aria-checked={rating === n} aria-label={`${n} stars`} onClick={() => setRating(n)}>
              <Star className={cn("size-9 transition", n <= rating ? "fill-sun text-sun" : "fill-line text-line")} />
            </button>
          ))}
        </div>
        <Input label="Title" name="review-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Spotless kitchen!" />
        <Textarea label="Your review" name="review-text" value={text} onChange={(e) => setText(e.target.value)} placeholder="What did your pro do well?" error={error} />
      </div>
    </Modal>
  );
}

function Addresses() {
  const customer = useCurrentCustomer()!;
  const { success } = useToast();
  const [editing, setEditing] = useState<Address | "new" | null>(null);
  const [deleting, setDeleting] = useState<Address | null>(null);

  const save = (list: Address[]) => patch("customers", (c) => c.id === customer.id, { addresses: list });

  return (
    <Panel title="Saved addresses" action={<Button size="sm" icon={<Plus className="size-4" />} onClick={() => setEditing("new")}>Add address</Button>}>
      {customer.addresses.length === 0 ? (
        <EmptyState icon={<MapPin className="size-6" />} title="No saved addresses" description="Save your home to book even faster." action={<Button onClick={() => setEditing("new")}>Add address</Button>} />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {customer.addresses.map((a, i) => (
            <div key={a.id} className="rounded-2xl border border-line p-5">
              <div className="flex items-start justify-between gap-2">
                <p className="flex items-center gap-2 font-extrabold">
                  <Home className="size-4 text-brand" /> {a.label}
                </p>
                {i === 0 ? <Badge tone="brand">Default</Badge> : (
                  <button className="text-xs font-semibold text-brand hover:underline" onClick={() => { save([a, ...customer.addresses.filter((x) => x.id !== a.id)]); success("Default address updated"); }}>
                    Make default
                  </button>
                )}
              </div>
              <p className="mt-2 text-sm text-ink-soft">
                {a.unit && <>{a.unit}, </>}
                {a.street}
                <br />
                {a.city} {a.postcode}
              </p>
              <div className="mt-4 flex gap-2">
                <Button size="sm" variant="soft" icon={<Pencil className="size-3.5" />} onClick={() => setEditing(a)}>
                  Edit
                </Button>
                <Button size="sm" variant="ghost" className="text-danger" icon={<Trash2 className="size-3.5" />} onClick={() => setDeleting(a)}>
                  Delete
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
      {editing && (
        <AddressModal
          initial={editing === "new" ? undefined : editing}
          onClose={() => setEditing(null)}
          onSave={(v) => {
            if (editing === "new") save([...customer.addresses, { ...v, unit: v.unit ?? "", id: uid("adr") }]);
            else save(customer.addresses.map((a) => (a.id === editing.id ? { ...a, ...v, unit: v.unit ?? "" } : a)));
            success(editing === "new" ? "Address added" : "Address updated");
            setEditing(null);
          }}
        />
      )}
      <ConfirmDialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        title="Delete this address?"
        description={deleting ? `${deleting.label}: ${deleting.street}, ${deleting.postcode}` : ""}
        confirmLabel="Delete"
        onConfirm={() => {
          if (deleting) save(customer.addresses.filter((a) => a.id !== deleting.id));
          success("Address deleted");
        }}
      />
    </Panel>
  );
}

function AddressModal({ initial, onClose, onSave }: { initial?: Address; onClose: () => void; onSave: (v: AddressValues) => void }) {
  const { register, handleSubmit, formState } = useForm<AddressValues>({ resolver: zodResolver(addressSchema), defaultValues: initial ?? { label: "Home", postcode: "", street: "", city: "", unit: "" } });
  return (
    <Modal open onClose={onClose} title={initial ? "Edit address" : "Add an address"} footer={<Button onClick={handleSubmit(onSave)}>Save address</Button>}>
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={handleSubmit(onSave)} noValidate>
        <Input label="Label" placeholder="Home, Office…" wrapClassName="sm:col-span-2" error={formState.errors.label?.message} {...register("label")} />
        <Input label="Postcode" className="uppercase" error={formState.errors.postcode?.message} {...register("postcode")} />
        <Input label="Town or city" error={formState.errors.city?.message} {...register("city")} />
        <Input label="Street address" wrapClassName="sm:col-span-2" error={formState.errors.street?.message} {...register("street")} />
        <Input label="Flat / unit" optional wrapClassName="sm:col-span-2" {...register("unit")} />
        <button type="submit" className="hidden" />
      </form>
    </Modal>
  );
}

const profileSchema = z.object({ name: nameField, phone: phoneField });

function Profile() {
  const customer = useCurrentCustomer()!;
  const { success } = useToast();
  const { register, handleSubmit, formState, reset } = useForm<z.infer<typeof profileSchema>>({ resolver: zodResolver(profileSchema), defaultValues: { name: customer.name, phone: customer.phone } });
  return (
    <div className="space-y-6">
    <Panel title="Personal information">
      <form
        noValidate
        className="grid max-w-2xl gap-5 sm:grid-cols-2"
        onSubmit={handleSubmit(async (v) => {
          patch("customers", (c) => c.id === customer.id, v);
          reset(v);
          success("Profile saved");
        })}
      >
        <Input label="Full name" wrapClassName="sm:col-span-2" error={formState.errors.name?.message} {...register("name")} />
        <Input label="Email" type="email" value={customer.email} readOnly disabled hint="Your email is your login and can't be changed here. Contact us if you need to update it." />
        <Input label="Phone" type="tel" error={formState.errors.phone?.message} {...register("phone")} />
        <div className="flex items-center gap-3 sm:col-span-2">
          <Button type="submit" loading={formState.isSubmitting} disabled={!formState.isDirty}>
            Save changes
          </Button>
          {!formState.isDirty && <span className="text-sm text-muted">No unsaved changes</span>}
        </div>
      </form>
      <p className="mt-6 text-xs text-muted">Member since {formatDate(customer.createdAt.slice(0, 10), { month: "long", year: "numeric" })}</p>
    </Panel>
    <PaymentCardPanel />
    <PaymentHistory />
    </div>
  );
}

const pwSchema = z.object({ current: z.string().min(1, "Enter your current password"), password: passwordField, confirm: z.string() }).refine((v) => v.password === v.confirm, { message: "Passwords don't match", path: ["confirm"] });

function SettingsTab() {
  const customer = useCurrentCustomer()!;
  const router = useRouter();
  const { success, error } = useToast();
  const [deleteOpen, setDeleteOpen] = useState(false);
  const pw = useForm<z.infer<typeof pwSchema>>({ resolver: zodResolver(pwSchema) });
  return (
    <div className="space-y-6">
      <Panel title="Notifications">
        <div className="divide-y divide-line">
          <div className="py-2">
            <Toggle checked={customer.smsReminders} onChange={(v) => { patch("customers", (c) => c.id === customer.id, { smsReminders: v }); success("Preference saved"); }} label="Reminder emails" description="An email the day before each clean" />
          </div>
          <div className="py-2">
            <Toggle checked={customer.marketing} onChange={(v) => { patch("customers", (c) => c.id === customer.id, { marketing: v }); success("Preference saved"); }} label="Offers and news" description="Ginnara may email you about offers" />
          </div>
        </div>
      </Panel>
      <Panel title="Change password">
        <form
          noValidate
          className="grid max-w-2xl gap-5 sm:grid-cols-3"
          onSubmit={pw.handleSubmit(async (v) => {
            if (!(await verifyPassword(v.current))) return pw.setError("current", { message: "Current password is incorrect" });
            const err = await updatePassword(v.password);
            if (err) return pw.setError("password", { message: err });
            pw.reset({ current: "", password: "", confirm: "" });
            success("Password updated");
          })}
        >
          <p className="text-sm text-ink-soft sm:col-span-3">
            Signed in with Google? You don&apos;t need a password. To set one, use <a href="/forgot-password" className="font-semibold underline underline-offset-2">Reset password</a>.
          </p>
          <PasswordInput label="Current" autoComplete="current-password" error={pw.formState.errors.current?.message} {...pw.register("current")} />
          <PasswordInput label="New" autoComplete="new-password" error={pw.formState.errors.password?.message} {...pw.register("password")} />
          <PasswordInput label="Confirm" autoComplete="new-password" error={pw.formState.errors.confirm?.message} {...pw.register("confirm")} />
          <div className="sm:col-span-3">
            <Button type="submit" variant="dark" loading={pw.formState.isSubmitting}>
              Update password
            </Button>
          </div>
        </form>
      </Panel>
      <Panel title="Danger zone">
        <p className="text-sm text-ink-soft">Deleting your account permanently removes your login, profile and saved addresses. Records of past bookings are kept for our accounts.</p>
        <Button variant="danger" className="mt-4" icon={<Trash2 className="size-4" />} onClick={() => setDeleteOpen(true)}>
          Delete account
        </Button>
      </Panel>
      <ConfirmDialog
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title="Delete your account?"
        description="This can't be undone. You'll be signed out immediately."
        confirmLabel="Delete my account"
        onConfirm={async () => {
          const res = await deleteMyAccountAction();
          if (!res.ok) return error("Couldn't delete your account", res.error);
          leaving.current = true;
          await logoutCustomer();
          success("Account deleted");
          router.push("/");
        }}
      />
    </div>
  );
}
