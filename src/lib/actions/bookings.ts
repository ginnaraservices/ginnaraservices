"use server";

import type { Booking, Coupon, Customer, Location, Service, ServiceExtra, SiteSettings } from "@/types";
import type { BookingDraft } from "@/lib/bookings";
import { currentUser, supabaseAdmin } from "@/lib/supabase/server";
import { calculatePrice } from "@/lib/pricing";
import { cancellationTerms, canReschedule, hoursUntil, isUpcoming, POLICY } from "@/lib/policy";
import { DEFAULT_SETTINGS } from "@/data/mock-settings";
import { bookingRef, uid } from "@/lib/utils";

type Fail = { ok: false; error: string };
const fail = (error: string): Fail => ({ ok: false, error });

async function all<T>(table: string): Promise<T[]> {
  const { data, error } = await supabaseAdmin().from(table).select("data");
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => r.data as T);
}

async function one<T>(table: string, id: string): Promise<T | null> {
  const { data } = await supabaseAdmin().from(table).select("data").eq("id", id).maybeSingle();
  return (data?.data as T) ?? null;
}

async function save(table: string, id: string, data: unknown) {
  const { error } = await supabaseAdmin().from(table).upsert({ id, data });
  if (error) throw new Error(error.message);
}

async function notifyAdmins(title: string, body: string, type: "booking" | "customer" | "pro" = "booking") {
  const id = uid("ntf");
  await supabaseAdmin().from("notifications").insert({ id, data: { id, type, title, body, createdAt: new Date().toISOString(), read: false, section: type === "booking" ? "bookings" : type === "pro" ? "pros" : "customers" } });
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^\d{2}:\d{2}$/;
const outward = (pc: string) => pc.trim().toUpperCase().match(/^([A-Z]{1,2})\d/)?.[1] ?? "";

async function myBooking(ref: string) {
  const user = await currentUser();
  if (!user) return { error: "Please sign in again." } as const;
  const booking = await one<Booking>("bookings", ref);
  if (!booking || booking.customerId !== user.id) return { error: "Booking not found." } as const;
  return { booking } as const;
}

/** Create a booking. The price is always recalculated here from the live prices — never trusted from the browser. */
export async function createBookingAction(draft: BookingDraft): Promise<{ ok: true; booking: Booking } | Fail> {
  try {
    const user = await currentUser();
    if (!user) return fail("Please sign in to book.");
    if (user.role !== "customer") return fail("Please book with a customer account.");

    const [services, extras, locations, coupons, settingsRow, customer] = await Promise.all([
      all<Service>("services"),
      all<ServiceExtra>("extras"),
      all<Location>("locations"),
      all<Coupon>("coupons"),
      one<SiteSettings>("site_config", "settings"),
      one<Customer>("customers", user.id),
    ]);
    const settings = { ...DEFAULT_SETTINGS, ...settingsRow };
    if (!customer) return fail("We couldn't find your customer profile. Please sign out and in again.");
    if (customer.status === "suspended") return fail("This account has been suspended. Please contact support.");

    const service = services.find((s) => s.slug === draft.serviceSlug && s.active && s.bookingMode !== "quote");
    if (!service || !draft.options) return fail("This service can't be booked online.");

    const o = draft.options;
    const pkg = service.packages?.length ? service.packages.find((p) => p.id === o.packageId) : undefined;
    if (service.packages?.length && !pkg) return fail("Choose your property size.");
    const hours = pkg ? pkg.hours : Number(o.hours);
    if (!pkg && !(hours >= service.minHours && hours <= 12)) return fail(`Choose at least ${service.minHours} hours.`);
    const options = {
      ...o,
      hours,
      frequency: service.allowsFrequency ? o.frequency : "once",
      extras: o.extras.filter((id) => service.extras.includes(id)),
    } as typeof o;

    if (!DATE.test(draft.date) || !TIME.test(draft.time)) return fail("Choose a date and time.");
    const minNotice = POLICY.minNoticeHours;
    if (hoursUntil({ date: draft.date, time: draft.time }) < minNotice) return fail(`Bookings must start at least ${minNotice} hours from now. Please choose a later time.`);

    const area = outward(draft.address.postcode);
    const covered = locations.filter((l) => l.active).some((l) => l.postcodes.map((p) => p.toUpperCase()).includes(area));
    if (!covered) return fail(`Sorry, we don't cover ${area || "that"} postcodes yet.`);
    if (service.kind === "cleaning" && !draft.equipmentConfirmed) return fail("Please confirm you'll provide a vacuum cleaner and mop.");
    if (draft.forWhom === "loved" && (!draft.recipient.name.trim() || !draft.recipient.phone.trim())) return fail("Add the name and phone of the person you're booking for.");

    const pricing = calculatePrice(service, options, settings, { code: draft.couponCode, coupons }, extras);

    let ref = bookingRef();
    for (let i = 0; i < 5 && (await one("bookings", ref)); i++) ref = bookingRef();

    const booking: Booking = {
      ref,
      serviceId: service.id,
      serviceName: service.name,
      options,
      address: { street: draft.address.street, city: draft.address.city, postcode: draft.address.postcode.toUpperCase(), unit: draft.address.unit },
      date: draft.date,
      time: draft.time,
      // Other times the customer can do on that day — the admin may assign the partner at any of them
      altTimes: [...new Set(draft.altTimes ?? [])].filter((t) => TIME.test(t) && t !== draft.time && hoursUntil({ date: draft.date, time: t }) >= minNotice).sort().slice(0, 12),
      customer: { name: customer.name, email: customer.email, phone: customer.phone },
      forWhom: draft.forWhom,
      recipient: draft.forWhom === "loved" ? { name: draft.recipient.name.trim(), phone: draft.recipient.phone.trim() } : undefined,
      notes: String(draft.notes ?? "").slice(0, 500),
      accessNotes: String(draft.accessNotes ?? "").slice(0, 500),
      parking: !!draft.parking,
      paymentMethod: draft.payment || undefined,
      equipmentConfirmed: service.kind === "cleaning" ? true : undefined,
      pricing,
      status: "pending",
      customerId: user.id,
      createdAt: new Date().toISOString(),
    };
    await save("bookings", ref, booking);

    if (pricing.couponCode) {
      const c = coupons.find((x) => x.code === pricing.couponCode);
      if (c) await save("coupons", c.id, { ...c, uses: c.uses + 1 });
    }
    await notifyAdmins("New booking", `${booking.customer.name} booked ${booking.serviceName} for ${booking.date} at ${booking.time} (${ref}).`);
    return { ok: true, booking };
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Something went wrong. Please try again.");
  }
}

/** Customer cancellation with the refund policy (full / 50% / none) applied on the server. */
export async function cancelBookingAction(ref: string): Promise<{ ok: true; booking: Booking; terms: ReturnType<typeof cancellationTerms> } | Fail> {
  const found = await myBooking(ref);
  if ("error" in found) return fail(found.error!);
  const b = found.booking;
  if (!isUpcoming(b)) return fail("This booking can no longer be cancelled.");
  const terms = cancellationTerms(b);
  const now = new Date().toISOString();
  const booking: Booking = {
    ...b,
    status: "cancelled",
    cancelledAt: now,
    refundPct: terms.pct,
    refundAmount: terms.refund,
    cancellationFee: terms.fee,
    paymentStatus: terms.pct === 100 ? "refunded" : terms.pct > 0 ? "partially_refunded" : "paid",
    refundedAt: terms.pct > 0 ? now : undefined,
  };
  await save("bookings", ref, booking);
  const outcome = terms.pct === 100 ? "full refund" : terms.pct > 0 ? `${terms.pct}% refund (£${terms.refund.toFixed(2)}), fee £${terms.fee.toFixed(2)}` : `no refund, £${terms.fee.toFixed(2)} charged`;
  await notifyAdmins("Booking cancelled by customer", `${b.customer.name} cancelled ${ref} (${Math.max(0, Math.floor(terms.hours))}h before start): ${outcome}.`);
  return { ok: true, booking, terms };
}

/** Customer reschedule — only more than 24 hours before the current start. */
export async function rescheduleBookingAction(ref: string, date: string, time: string): Promise<{ ok: true; booking: Booking } | Fail> {
  const found = await myBooking(ref);
  if ("error" in found) return fail(found.error!);
  const b = found.booking;
  if (!canReschedule(b)) return fail("Bookings can only be rescheduled more than 24 hours before the start time.");
  if (!DATE.test(date) || !TIME.test(time)) return fail("Choose a new date and time.");
  if (hoursUntil({ date, time }) < POLICY.minNoticeHours) return fail(`The new time must be at least ${POLICY.minNoticeHours} hours from now.`);
  if (date === b.date && time === b.time) return fail("Choose a different date or time.");
  // A new time needs a new partner check, so the booking goes back to "waiting for a partner"
  const booking: Booking = {
    ...b,
    date,
    time,
    altTimes: [],
    requestedTimes: [time],
    proId: undefined,
    assignedAt: undefined,
    status: "pending",
    rescheduledAt: new Date().toISOString(),
    rescheduledFrom: { date: b.date, time: b.time },
  };
  await save("bookings", ref, booking);
  await notifyAdmins("Booking rescheduled — assign a partner", `${b.customer.name} moved ${ref} from ${b.date} ${b.time} to ${date} ${time}${b.proId ? ". The previous partner was removed — please assign a partner again." : "."}`);
  return { ok: true, booking };
}

/** Help centre "Find my booking": reference + the email it was booked with. */
export async function findBookingAction(ref: string, email: string): Promise<Booking | null> {
  if (!/^GN-[A-Z0-9]{6}$/i.test(ref.trim()) || !email.includes("@")) return null;
  const b = await one<Booking>("bookings", ref.trim().toUpperCase());
  return b && b.customer.email.toLowerCase() === email.trim().toLowerCase() ? b : null;
}

/** Look up one discount code for the booking form (the full coupon list stays private). */
export async function checkCouponAction(code: string): Promise<Coupon | null> {
  const clean = code.trim().toUpperCase();
  if (!clean || clean.length > 30) return null;
  const coupons = await all<Coupon>("coupons");
  return coupons.find((c) => c.code.toUpperCase() === clean) ?? null;
}
