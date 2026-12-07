"use client";

import { motion } from "framer-motion";
import { CalendarPlus, CheckCircle2, Copy, Info, Search } from "lucide-react";
import { LinkButton } from "@/components/common/Button";
import { useToast } from "@/components/common/Toast";
import { EmptyState, Spinner } from "@/components/common/ui";
import { BookingDetails } from "./BookingDetails";
import { useCurrentCustomer, useHydrated, useStore } from "@/hooks/useStore";
import { londonTime } from "@/lib/policy";
import { GAP_DAYS } from "@/lib/series";

export function Confirmation({ bookingRef }: { bookingRef: string }) {
  const hydrated = useHydrated();
  const bookings = useStore("bookings");
  const customer = useCurrentCustomer();
  const { success, info } = useToast();
  const booking = bookings.find((b) => b.ref === bookingRef);

  if (!hydrated) return <Spinner label="Loading your booking" />;
  if (!booking) {
    return (
      <div className="container-site py-20">
        <EmptyState icon={<Search className="size-6" />} title="Booking not found" description={`We couldn't find booking ${bookingRef} . Sign in with the account that made it, or look it up with your reference.`} action={<LinkButton href="/help#find-booking">Find a booking</LinkButton>} />
      </div>
    );
  }

  /** Calendar file: UK time converted to UTC, real end time, and the repeat rule for a regular plan */
  const icsHref = () => {
    const utc = (d: Date) =>
      d
        .toISOString()
        .replace(/[-:]/g, "")
        .replace(/\.\d{3}/, "");
    const esc = (t: string) =>
      t
        .replace(/\\/g, "\\\\")
        .replace(/[,;]/g, (c) => `\\${c}`)
        .replace(/\n/g, "\\n");
    const start = londonTime(booking.date, booking.time);
    const end = new Date(start.getTime() + booking.options.hours * 3_600_000);
    const every = booking.series && booking.series.frequency !== "once" ? GAP_DAYS[booking.series.frequency] / 7 : 0;
    const ics = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Ginnara//EN",
      "BEGIN:VEVENT",
      `UID:${booking.series?.id ?? booking.ref}@ginnaraservices.co.uk`,
      `DTSTAMP:${utc(new Date())}`,
      `DTSTART:${utc(start)}`,
      `DTEND:${utc(end)}`,
      ...(every ? [`RRULE:FREQ=WEEKLY;INTERVAL=${every}`] : []),
      `SUMMARY:${esc(`Ginnara ${booking.serviceName}`)}`,
      `LOCATION:${esc(`${booking.address.street}, ${booking.address.city} ${booking.address.postcode}`)}`,
      `DESCRIPTION:${esc(`Booking ref ${booking.ref}. Please have a vacuum cleaner and mop ready. Manage your booking: ${window.location.origin}/account`)}`,
      "BEGIN:VALARM",
      "TRIGGER:-P1D",
      "ACTION:DISPLAY",
      "DESCRIPTION:Ginnara cleaning tomorrow",
      "END:VALARM",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");
    return `data:text/calendar;charset=utf-8,${encodeURIComponent(ics)}`;
  };

  return (
    <div className="bg-cream-2 py-10 lg:py-16">
      <div className="container-site">
        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} className="bg-brand-gradient relative mb-8 overflow-hidden rounded-[36px] px-6 py-10 text-center text-white sm:px-10">
          <div className="absolute -top-16 -left-10 size-56 rounded-full bg-white/10" />
          <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ type: "spring", delay: 0.2 }} className="relative mx-auto grid size-20 place-items-center rounded-full bg-white text-success">
            <CheckCircle2 className="size-11" />
          </motion.span>
          <h1 className="relative mt-5 text-4xl font-extrabold sm:text-5xl">{booking.status === "cancelled" ? "Booking cancelled" : booking.proId ? "You're all booked!" : "Booking received!"}</h1>
          <p className="relative mx-auto mt-3 max-w-xl text-lg text-white/90">{booking.status === "cancelled" ? "This booking has been cancelled." : booking.proId ? "Your cleaner is confirmed. Keep your reference handy:" : "We'll confirm your cleaner within 12 hours — you'll see them in your account. Keep your reference handy:"}</p>
          <button
            onClick={() => {
              navigator.clipboard?.writeText(booking.ref).then(
                () => success("Reference copied"),
                () => info("Your reference", booking.ref),
              );
            }}
            className="relative mt-5 inline-flex items-center gap-2 rounded-full bg-white px-6 py-3 font-display text-2xl font-extrabold tracking-wider text-ink"
          >
            {booking.ref} <Copy className="size-5 text-muted" />
          </button>
        </motion.div>

        {booking.status !== "cancelled" && booking.equipmentConfirmed && (
          <p className="mb-6 flex items-start gap-3 rounded-3xl border-2 border-sun bg-sun/15 px-5 py-4 text-[15px] leading-relaxed">
            <Info className="mt-0.5 size-5 shrink-0" />
            <span>
              <strong>Reminder:</strong> please have a working <strong>vacuum cleaner and mop</strong> ready for your cleaner on {booking.date.split("-").reverse().join("/")} — our pros don&apos;t bring equipment.
            </span>
          </p>
        )}
        <BookingDetails booking={booking} />

        <div className="mt-8 flex flex-wrap gap-3">
          <a href={icsHref()} download={`ginnara-${booking.ref}.ics`} className="inline-flex h-11 items-center gap-2 rounded-full bg-white px-6 text-[15px] font-semibold shadow-soft hover:shadow-lift">
            <CalendarPlus className="size-4" /> Add to calendar
          </a>
          {customer ? (
            <LinkButton href={`/account?tab=bookings&booking=${booking.ref}`} variant="dark">
              View in my account
            </LinkButton>
          ) : (
            <LinkButton href="/register" variant="dark">
              Create an account to manage bookings
            </LinkButton>
          )}
          <LinkButton href="/" variant="ghost">
            Back to home
          </LinkButton>
        </div>
        {!customer && <p className="mt-4 text-sm text-ink-soft">Tip: you can look this booking up any time from the Help centre using your reference and email — or register with {booking.customer.email} to see it in your account.</p>}
      </div>
    </div>
  );
}
