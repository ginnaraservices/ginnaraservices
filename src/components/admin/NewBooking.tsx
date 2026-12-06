"use client";

import { Search, UserPlus, X } from "lucide-react";
import { useState } from "react";
import type { Booking, BookingOptions, Customer, Frequency } from "@/types";
import { Button } from "@/components/common/Button";
import { Checkbox, Input, Select, Textarea } from "@/components/common/Field";
import { Modal } from "@/components/common/Modal";
import { useToast } from "@/components/common/Toast";
import { useStore } from "@/hooks/useStore";
import { adminAddCustomerAction, adminCreateBookingAction } from "@/lib/actions/admin";
import { ALL_SLOTS } from "@/lib/availability";
import { emptyDraft } from "@/lib/bookings";
import { hoursUntil } from "@/lib/policy";
import { calculatePrice, defaultOptions, recommendedHours } from "@/lib/pricing";
import { FREQ_NAME } from "@/lib/series";
import { upsertLocal } from "@/lib/storage";
import { gbp2, toISODate } from "@/lib/utils";

const range = (from: number, to: number, label: (n: number) => string) => Array.from({ length: to - from + 1 }, (_, i) => ({ value: String(from + i), label: label(from + i) }));

/** Admin takes a booking by phone: pick (or add) the customer, then the clean, address and time */
export function NewBooking({ onClose, onCreated }: { onClose: () => void; onCreated: (b: Booking) => void }) {
  const { success, error, info } = useToast();
  const customers = useStore("customers");
  const services = useStore("services").filter((s) => s.active && s.bookingMode !== "quote");
  const extras = useStore("extras");
  const settings = useStore("settings");
  const coupons = useStore("coupons");

  const [customer, setCustomer] = useState<Customer | null>(null);
  const [search, setSearch] = useState("");
  const [adding, setAdding] = useState(false);
  const [person, setPerson] = useState({ name: "", email: "", phone: "" });
  const [draft, setDraft] = useState(emptyDraft);
  const [busy, setBusy] = useState(false);

  const service = services.find((s) => s.slug === draft.serviceSlug);
  const o = draft.options;
  const set = (v: Partial<typeof draft>) => setDraft((d) => ({ ...d, ...v }));
  const setO = (v: Partial<BookingOptions>) => setDraft((d) => ({ ...d, options: { ...d.options!, ...v } }));
  const setA = (v: Partial<typeof draft.address>) => setDraft((d) => ({ ...d, address: { ...d.address, ...v } }));

  const term = search.trim().toLowerCase();
  const matches = customers.filter((c) => c.status !== "suspended" && `${c.name} ${c.email} ${c.phone}`.toLowerCase().includes(term)).slice(0, 5);
  const choose = (c: Customer) => {
    setCustomer(c);
    setAdding(false);
    const a = c.addresses[0];
    if (a && !draft.address.postcode) setA({ street: a.street, city: a.city, postcode: a.postcode, unit: a.unit });
  };

  const price = service && o ? calculatePrice(service, o, settings, { code: draft.couponCode, coupons }, extras) : null;
  const ready = (customer || (adding && person.name && person.email && person.phone)) && service && o && draft.address.street.trim() && draft.address.postcode.trim() && draft.date && draft.time && (service.kind !== "cleaning" || draft.equipmentConfirmed);

  const save = async () => {
    setBusy(true);
    try {
      let who = customer;
      if (!who) {
        const added = await adminAddCustomerAction(person);
        if (!added.ok) return error("Couldn't add the customer", added.error);
        who = added.row;
        upsertLocal("customers", who);
        setCustomer(who);
        setAdding(false);
        if (!added.emailed) info("Customer added, but the email wasn't sent", "Ask them to use Reset password on the login page.");
      }
      const res = await adminCreateBookingAction(who.id, draft);
      if (!res.ok) return error("Couldn't create the booking", res.error);
      upsertLocal("bookings", res.booking);
      success("Booking created", `${res.booking.ref} · ${who.name}`);
      onCreated(res.booking);
    } catch {
      error("Couldn't create the booking", "Please check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={busy ? () => undefined : onClose}
      title="New booking"
      description="For a customer who phoned or messaged you"
      size="lg"
      footer={
        <>
          {price && (
            <p className="mr-auto self-center text-sm text-ink-soft">
              Total <strong className="text-xl text-ink">{gbp2(price.total)}</strong>
              {o!.frequency !== "once" && " per visit"}
            </p>
          )}
          <Button loading={busy} disabled={!ready} onClick={save}>
            Create booking
          </Button>
        </>
      }
    >
      <div className="space-y-7">
        <section>
          <h3 className="mb-3 font-extrabold">1. Customer</h3>
          {customer ? (
            <div className="flex items-center justify-between gap-3 rounded-2xl bg-cream-2 px-4 py-3 text-sm">
              <span className="min-w-0">
                <span className="block font-semibold">{customer.name}</span>
                <span className="block truncate text-ink-soft">
                  {customer.phone || "No phone number"} · {customer.email}
                </span>
              </span>
              <Button size="sm" variant="ghost" onClick={() => setCustomer(null)} icon={<X className="size-4" />}>
                Change
              </Button>
            </div>
          ) : adding ? (
            <div>
              <div className="grid gap-3 sm:grid-cols-3">
                <Input label="Full name" name="nb-name" value={person.name} onChange={(e) => setPerson({ ...person, name: e.target.value })} />
                <Input label="Phone" name="nb-phone" type="tel" value={person.phone} onChange={(e) => setPerson({ ...person, phone: e.target.value })} />
                <Input label="Email" name="nb-email" type="email" value={person.email} onChange={(e) => setPerson({ ...person, email: e.target.value })} />
              </div>
              <p className="mt-2 text-xs text-muted">We&apos;ll email them a link to set a password, so they can see their booking.</p>
              <button type="button" onClick={() => setAdding(false)} className="mt-2 text-sm font-semibold text-brand hover:underline">
                Choose an existing customer
              </button>
            </div>
          ) : (
            <div>
              <Input name="nb-search" aria-label="Search customers" placeholder="Search name, phone or email" leading={<Search className="size-4" />} value={search} onChange={(e) => setSearch(e.target.value)} />
              <ul className="mt-2 divide-y divide-line rounded-2xl border border-line">
                {matches.map((c) => (
                  <li key={c.id}>
                    <button type="button" onClick={() => choose(c)} className="flex w-full flex-wrap justify-between gap-x-3 px-4 py-2.5 text-left text-sm hover:bg-cream-2">
                      <span className="font-semibold">{c.name}</span>
                      <span className="text-muted">{c.phone || c.email}</span>
                    </button>
                  </li>
                ))}
                <li>
                  <button type="button" onClick={() => setAdding(true)} className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm font-semibold text-brand hover:bg-cream-2">
                    <UserPlus className="size-4" /> Add a new customer
                  </button>
                </li>
              </ul>
            </div>
          )}
        </section>

        <section>
          <h3 className="mb-3 font-extrabold">2. Clean</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <Select
              label="Service"
              name="nb-service"
              placeholder="Choose a service"
              value={draft.serviceSlug}
              options={services.map((s) => ({ value: s.slug, label: s.name }))}
              onChange={(e) => {
                const s = services.find((x) => x.slug === e.target.value);
                set({ serviceSlug: e.target.value, options: s ? { ...defaultOptions(s), frequency: "once" } : null });
              }}
            />
            {service?.allowsFrequency && o && <Select label="How often" name="nb-freq" value={o.frequency} onChange={(e) => setO({ frequency: e.target.value as Frequency })} options={[{ value: "once", label: "Just once" }, ...Object.entries(FREQ_NAME).map(([value, label]) => ({ value, label }))]} />}
          </div>
          {service && o && (
            <div className="mt-3 space-y-3">
              {service.packages?.length ? (
                <Select label="Property size" name="nb-package" value={o.packageId} onChange={(e) => setO({ packageId: e.target.value, hours: service.packages!.find((p) => p.id === e.target.value)!.hours })} options={service.packages.map((p) => ({ value: p.id, label: `${p.label} — ${gbp2(p.price)}` }))} />
              ) : (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  <Select label="Bedrooms" name="nb-beds" value={String(o.bedrooms)} onChange={(e) => setO({ bedrooms: +e.target.value, hours: recommendedHours(service, +e.target.value, o.bathrooms) })} options={range(0, 8, (n) => (n ? String(n) : "Studio"))} />
                  <Select label="Bathrooms" name="nb-baths" value={String(o.bathrooms)} onChange={(e) => setO({ bathrooms: +e.target.value, hours: recommendedHours(service, o.bedrooms, +e.target.value) })} options={range(1, 6, String)} />
                  <Select label="Hours" name="nb-hours" value={String(o.hours)} onChange={(e) => setO({ hours: +e.target.value })} options={Array.from({ length: (12 - service.minHours) * 2 + 1 }, (_, i) => service.minHours + i / 2).map((h) => ({ value: String(h), label: `${h} hours` }))} />
                </div>
              )}
              <div className="grid gap-2 sm:grid-cols-2">
                {extras
                  .filter((x) => service.extras.includes(x.id))
                  .map((x) => (
                    <Checkbox key={x.id} id={`nb-x-${x.id}`} label={x.price ? `${x.label} (+${gbp2(x.price)})` : x.label} checked={o.extras.includes(x.id)} onChange={(e) => setO({ extras: e.target.checked ? [...o.extras, x.id] : o.extras.filter((id) => id !== x.id) })} />
                  ))}
                <Checkbox id="nb-supplies" label={`Cleaner brings cleaning products (+${gbp2(settings.suppliesPerHour)}/h)`} checked={o.supplies} onChange={(e) => setO({ supplies: e.target.checked })} />
              </div>
            </div>
          )}
        </section>

        <section>
          <h3 className="mb-3 font-extrabold">3. Address</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <Input label="Street and number" name="nb-street" value={draft.address.street} onChange={(e) => setA({ street: e.target.value })} />
            <Input label="Flat or floor" optional name="nb-unit" value={draft.address.unit} onChange={(e) => setA({ unit: e.target.value })} />
            <Input label="City" name="nb-city" value={draft.address.city} onChange={(e) => setA({ city: e.target.value })} />
            <Input label="Postcode" name="nb-postcode" value={draft.address.postcode} onChange={(e) => setA({ postcode: e.target.value })} />
          </div>
        </section>

        <section>
          <h3 className="mb-3 font-extrabold">4. Date and time</h3>
          <DateTimeFields date={draft.date} time={draft.time} onChange={set} />
        </section>

        <section className="space-y-3">
          <Textarea label="Notes for the cleaner" optional name="nb-notes" maxLength={500} value={draft.notes} onChange={(e) => set({ notes: e.target.value })} className="min-h-16" placeholder="Parking, keys, pets, what to focus on" />
          <Input label="Discount code" optional name="nb-code" value={draft.couponCode} onChange={(e) => set({ couponCode: e.target.value })} />
          {service?.kind === "cleaning" && <Checkbox id="nb-equipment" label="The customer will provide a vacuum cleaner and mop" checked={draft.equipmentConfirmed} onChange={(e) => set({ equipmentConfirmed: e.target.checked })} />}
        </section>
      </div>
    </Modal>
  );
}

/** Any future date and time — staff aren't held to the customers' 24-hour notice */
export function DateTimeFields({ date, time, onChange }: { date: string; time: string; onChange: (v: { date?: string; time?: string }) => void }) {
  return (
    <div className="grid grid-cols-2 gap-3">
      <Input label="Date" name="dt-date" type="date" min={toISODate(new Date())} value={date} onChange={(e) => onChange({ date: e.target.value, ...(time && e.target.value && hoursUntil({ date: e.target.value, time }) <= 0 ? { time: "" } : {}) })} />
      <Select label="Start time" name="dt-time" placeholder="Choose" disabled={!date} value={time} onChange={(e) => onChange({ time: e.target.value })} options={ALL_SLOTS.filter((t) => !date || hoursUntil({ date, time: t }) > 0).map((t) => ({ value: t, label: t }))} />
    </div>
  );
}
