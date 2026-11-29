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
import { Input, Textarea, Toggle } from "@/components/common/Field";
import { ConfirmDialog, Modal } from "@/components/common/Modal";
import { useToast } from "@/components/common/Toast";
import { Badge, EmptyState, PillTabs, Spinner, StatusBadge } from "@/components/common/ui";
import { BookingDetails } from "@/components/booking/BookingDetails";
import { BookingHistory } from "@/components/booking/BookingHistory";
import { topUpMySeriesAction } from "@/lib/actions/bookings";
import { FREQ_NAME, seriesLabel } from "@/lib/series";
import { londonTime } from "@/lib/policy";
import { BookingCalendar, TimeGrid } from "@/components/booking/flow/ui";
import { StatCard, Panel } from "./DashboardShell";
import { useCurrentCustomer, useHydrated, useStore } from "@/hooks/useStore";
import { logoutCustomer, updatePassword, verifyPassword } from "@/lib/auth";
import { deleteMyAccountAction } from "@/lib/actions/auth";
import { cancelBooking, cancellationTerms, canReschedule, isUpcoming, POLICY, POLICY_LINES, rescheduleBooking } from "@/lib/bookings";
import { patch, upsertLocal } from "@/lib/storage";
import { addressSchema, nameField, passwordField, phoneField, type AddressValues } from "@/lib/validation";
import { cn, formatDate, gbp2, initials, sleep, uid } from "@/lib/utils";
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
      <div className="grid gap-4 sm:grid-cols-3">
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
  const { success, error } = useToast();
  const [filter, setFilter] = useState<"upcoming" | "past" | "cancelled">("upcoming");
  const [viewRef, setViewRef] = useState<string | null>(initialRef);
  const [cancelRef, setCancelRef] = useState<string | null>(null);
  const [rescheduleRef, setRescheduleRef] = useState<string | null>(null);
  const [reviewFor, setReviewFor] = useState<Booking | null>(null);
  const reviews = useStore("reviews");
  const services = useStore("services");

  const lists = {
    upcoming: mine.filter(isUpcoming).sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`)),
    past: mine.filter((b) => b.status === "completed" || (b.status !== "cancelled" && !isUpcoming(b))).sort((a, b) => b.date.localeCompare(a.date)),
    cancelled: mine.filter((b) => b.status === "cancelled").sort((a, b) => b.date.localeCompare(a.date)),
  };
  const list = lists[filter];
  const viewing = mine.find((b) => b.ref === viewRef);
  const cancelling = mine.find((b) => b.ref === cancelRef);
  const rescheduling = mine.find((b) => b.ref === rescheduleRef);
  const terms = cancelling ? cancellationTerms(cancelling) : null;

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
                    {b.status === "cancelled" && b.refundPct !== undefined && (
                      <p className="mt-1 text-xs font-semibold text-ink-soft">
                        {b.refundPct === 100 ? `Full refund · ${gbp2(b.refundAmount ?? 0)}` : b.refundPct > 0 ? `${b.refundPct}% refund · ${gbp2(b.refundAmount ?? 0)} back, ${gbp2(b.cancellationFee ?? 0)} fee` : `No refund · ${gbp2(b.cancellationFee ?? 0)} charged`}
                      </p>
                    )}
                    {isUpcoming(b) && !b.proId && <p className="mt-1 text-xs font-semibold text-[#9a6b00]">Waiting for a cleaner — confirmed within 12h of booking</p>}
                    {b.status === "confirmed" && b.proId && <p className="mt-1 text-xs font-semibold text-success">Cleaner confirmed</p>}
                    {b.rescheduledFrom && b.status !== "cancelled" && <p className="mt-1 text-xs text-ink-soft">Rescheduled from {formatDate(b.rescheduledFrom.date, { day: "numeric", month: "short" })} at {b.rescheduledFrom.time}</p>}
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

      {cancelling?.series && terms && (
        <CancelVisitModal booking={cancelling} terms={terms} onClose={() => setCancelRef(null)} />
      )}
      <ConfirmDialog
        open={!!cancelling && !cancelling.series}
        onClose={() => setCancelRef(null)}
        title="Cancel this booking?"
        description={
          cancelling && terms
            ? `${cancelling.serviceName} on ${formatDate(cancelling.date)} at ${cancelling.time} (${gbp2(cancelling.pricing.total)}). ${
                terms.pct === 100
                  ? `It's more than ${POLICY.fullRefundHours} hours away, so you'll get a full refund of ${gbp2(terms.refund)}.`
                  : terms.pct > 0
                    ? `It's less than ${POLICY.fullRefundHours} hours away, so you'll get a ${terms.pct}% refund of ${gbp2(terms.refund)} and ${gbp2(terms.fee)} will be kept as a late-cancellation fee.`
                    : `It's less than ${POLICY.noRefundHours} hours away, so no refund is due and the full ${gbp2(terms.fee)} will be charged.`
              } (Demo: no money moves.)`
            : ""
        }
        confirmLabel="Yes, cancel it"
        onConfirm={async () => {
          await sleep(500);
          if (!cancelling) return;
          let t: Awaited<ReturnType<typeof cancelBooking>> | null = null;
          try {
            t = await cancelBooking(cancelling.ref);
          } catch (e) {
            return error("Couldn't cancel", e instanceof Error ? e.message : "Please try again.");
          }
          success("Booking cancelled", t ? (t.pct === 100 ? `Full refund of ${gbp2(t.refund)} (demo).` : t.pct > 0 ? `${t.pct}% refund of ${gbp2(t.refund)} (demo).` : "No refund is due (demo).") : undefined);
        }}
      />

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
    const r = await rescheduleBooking(booking.ref, date, time, reason, repeat ? scope : "one");
    setSaving(false);
    if (!r.ok) {
      setReview(false);
      return setError(r.error);
    }
    success(repeat && scope === "future" ? "Repeat booking moved" : "Booking rescheduled", repeat && scope === "future" ? `${r.moved} visits now on ${weekday(date)}s at ${time}, starting ${formatDate(date)}.` : `${formatDate(date)} at ${time}`);
    if (r.partner === "retained") info("Same cleaner", repeat && scope === "future" ? "Your cleaner is free at the new times and stays the same." : "Your cleaner is free at the new time and stays the same.");
    else if (r.partner === "removed") info("Finding your cleaner", "Your previous cleaner isn't free at the new time. We'll assign another vetted cleaner and you'll see them here.");
    onClose();
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={review ? "Confirm new time" : "Reschedule booking"}
      description={`Currently ${formatDate(booking.date)} at ${booking.time} · ${booking.ref}`}
      size="lg"
      footer={
        review ? (
          <>
            <Button variant="ghost" onClick={() => setReview(false)} disabled={saving}>
              Back
            </Button>
            <Button loading={saving} onClick={confirm}>
              Confirm reschedule
            </Button>
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={onClose}>
              Keep current time
            </Button>
            <Button disabled={!date || !time} onClick={() => setReview(true)}>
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
              <p className="mt-1 font-semibold">{repeat && scope === "future" ? `${freq === "weekly" ? "Every" : freq === "every 2 weeks" ? "Every other" : "Every 4th"} ${weekday(date)} from ${formatDate(date, { day: "numeric", month: "long" })}` : long(date)}</p>
              <p>
                {time} · {booking.options.hours}h
              </p>
            </div>
          </div>
          <ul className="space-y-1.5 text-sm text-ink-soft">
            <li className="flex gap-2">
              <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" /> Same service, address and price ({gbp2(booking.pricing.total)}).
            </li>
            <li className="flex gap-2">
              <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" />
              {booking.proId ? "If your cleaner is free at the new time they stay the same; otherwise we'll assign another vetted cleaner." : "We'll assign a vetted cleaner for the new time."}
            </li>
            {repeat && (
              <li className="flex gap-2">
                <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" />
                {scope === "future" ? `This visit and all later visits move; your ${freq} cleaning continues from the new day and time.` : `Only this visit moves; your other ${freq} visits stay as they are.`}
              </li>
            )}
          </ul>
          <Textarea label="Reason for rescheduling" optional name="reschedule-reason" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. I'll be away that day" className="min-h-20" />
        </div>
      ) : (
        <>
          <p className="mb-5 rounded-2xl bg-cream-2 px-4 py-3 text-sm text-ink-soft">
            Free to reschedule until <strong className="text-ink">{deadlineText}</strong> ({POLICY.rescheduleHours} hours before your current start). Pick any time at least {POLICY.minNoticeHours} hours from now. Your price stays the same.
          </p>
          {repeat && (
            <>
              <p className="mb-3 font-extrabold">What do you want to move?</p>
              <ScopeChoice
                value={scope}
                onChange={setScope}
                one={{ title: "Only this visit", text: `Move just ${formatDate(booking.date, { weekday: "short", day: "numeric", month: "short" })}. Your other visits stay the same.` }}
                future={{ title: "This and all future visits", text: `Change the day or time of your ${freq} cleaning from this visit onwards.` }}
              />
              <div className="mb-6" />
            </>
          )}
          <p className="mb-3 font-extrabold">{repeat ? (scope === "future" ? "1. Choose the new first date" : "1. Choose a new date for this visit") : "1. Choose a new date"}</p>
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

/** Cancel one visit of a repeat booking, or this and all future visits (stops the repeat) */
function CancelVisitModal({ booking, terms, onClose }: { booking: Booking; terms: ReturnType<typeof cancellationTerms>; onClose: () => void }) {
  const { success, error } = useToast();
  const [scope, setScope] = useState<"one" | "future">("one");
  const [busy, setBusy] = useState(false);
  const freq = booking.series && booking.series.frequency !== "once" ? FREQ_NAME[booking.series.frequency].toLowerCase() : "";
  const refundText =
    terms.pct === 100
      ? `full refund of ${gbp2(terms.refund)}`
      : terms.pct > 0
        ? `${terms.pct}% refund of ${gbp2(terms.refund)} (${gbp2(terms.fee)} late-cancellation fee)`
        : `no refund — the full ${gbp2(terms.fee)} is charged`;
  const go = async () => {
    setBusy(true);
    try {
      const t = await cancelBooking(booking.ref, scope);
      success(scope === "future" ? "Repeat booking stopped" : "Visit cancelled", scope === "future" ? `${t.count} visit(s) cancelled. This visit: ${refundText} (demo).` : `${formatDate(booking.date)}: ${refundText} (demo).`);
      onClose();
    } catch (e) {
      error("Couldn't cancel", e instanceof Error ? e.message : "Please try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      title="Cancel your clean?"
      description={`${booking.serviceName} · ${seriesLabel(booking)} · ${formatDate(booking.date)} at ${booking.time}`}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Keep it
          </Button>
          <Button variant="danger" loading={busy} onClick={go}>
            {scope === "future" ? "Cancel all future visits" : "Cancel this visit"}
          </Button>
        </>
      }
    >
      <ScopeChoice
        value={scope}
        onChange={setScope}
        one={{ title: "Only this visit", text: `Skip ${formatDate(booking.date, { weekday: "short", day: "numeric", month: "short" })}. Your ${freq} cleaning carries on as normal.` }}
        future={{ title: "This and all future visits", text: `Stops your ${freq} cleaning from this date. Later visits are more than ${POLICY.fullRefundHours}h away, so they're refunded in full.` }}
      />
      <p className="mt-4 rounded-2xl bg-cream-2 px-4 py-3 text-sm text-ink-soft">
        This visit is {Math.max(0, Math.floor(terms.hours))} hours away: <strong className="text-ink">{refundText}</strong>. (Demo: no money moves.)
      </p>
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
  );
}

const pwSchema = z.object({ current: z.string().min(1, "Enter your current password"), password: passwordField, confirm: z.string() }).refine((v) => v.password === v.confirm, { message: "Passwords don't match", path: ["confirm"] });

function SettingsTab() {
  const customer = useCurrentCustomer()!;
  const router = useRouter();
  const { success } = useToast();
  const [deleteOpen, setDeleteOpen] = useState(false);
  const pw = useForm<z.infer<typeof pwSchema>>({ resolver: zodResolver(pwSchema) });
  return (
    <div className="space-y-6">
      <Panel title="Notifications">
        <div className="divide-y divide-line">
          <div className="py-2">
            <Toggle checked={customer.smsReminders} onChange={(v) => { patch("customers", (c) => c.id === customer.id, { smsReminders: v }); success("Preference saved"); }} label="SMS reminders" description="A text the day before each clean" />
          </div>
          <div className="py-2">
            <Toggle checked={customer.marketing} onChange={(v) => { patch("customers", (c) => c.id === customer.id, { marketing: v }); success("Preference saved"); }} label="Offers & cleaning tips" description="Monthly email, unsubscribe any time" />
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
          <Input label="Current" type="password" autoComplete="current-password" error={pw.formState.errors.current?.message} {...pw.register("current")} />
          <Input label="New" type="password" autoComplete="new-password" error={pw.formState.errors.password?.message} {...pw.register("password")} />
          <Input label="Confirm" type="password" autoComplete="new-password" error={pw.formState.errors.confirm?.message} {...pw.register("confirm")} />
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
          if (!res.ok) return;
          leaving.current = true;
          await logoutCustomer();
          success("Account deleted");
          router.push("/");
        }}
      />
    </div>
  );
}
