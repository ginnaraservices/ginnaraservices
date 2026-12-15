"use client";

import { ArrowRight, BadgeCheck, Clock, MapPin, Star, Users } from "lucide-react";
import Link from "next/link";
import { useSyncExternalStore } from "react";
import type { City } from "@/types";
import { LinkButton } from "@/components/common/Button";
import { Accordion, Photo, SectionHeading, Stars } from "@/components/common/ui";
import { PostcodeSearch } from "./PostcodeSearch";
import { ReviewCarousel } from "@/components/common/ReviewCarousel";
import { Breadcrumbs } from "./ServicePage";
import { CtaBand, HowItWorks } from "@/components/sections/InfoSections";
import { useActiveServices, useCities, useStore } from "@/hooks/useStore";
import { bookingHref, serviceHref } from "@/lib/routes";
import { isQuoteOnly, priceLabel, quoteMessage, whatsappHref } from "@/lib/services";
import { cn } from "@/lib/utils";
import { ProPhoto } from "@/components/common/ProPhoto";

export function CityPage({ city }: { city: City }) {
  const cities = useCities();
  const status = cities.find((c) => c.slug === city.slug);
  if (status && !status.open) return <ComingSoonCity city={city} />;
  return <OpenCityPage city={city} />;
}

/** A city we're not in yet: no booking, just "coming soon" and a pointer to where we clean today */
function ComingSoonCity({ city }: { city: City }) {
  const open = useCities().filter((c) => c.open);
  return (
    <>
      <section className="relative isolate overflow-hidden">
        <div className="absolute inset-0 -z-10">
          <Photo src={city.image} alt={city.name} fill priority sizes="100vw" className="grayscale-[40%]" />
          <div className="absolute inset-0 bg-gradient-to-r from-ink/90 via-ink/65 to-ink/30" />
        </div>
        <div className="container-site py-16 lg:py-28">
          <Breadcrumbs light items={[{ href: "/domestic-cleaning", label: "Cleaning" }, { label: city.name }]} />
          <span className="mt-6 inline-flex items-center gap-2 rounded-full bg-sun px-4 py-1.5 text-sm font-bold text-ink">
            <Clock className="size-4" /> Coming soon
          </span>
          <h1 className="mt-4 max-w-3xl text-[2.1rem] leading-[1.05] font-extrabold text-balance text-white sm:text-6xl">Ginnara is coming to {city.name}</h1>
          <p className="mt-4 max-w-xl text-lg text-white/90">
            We&apos;re not taking bookings in {city.name} yet. Right now we clean homes across {open.map((c) => c.name).join(" and ") || "London"} — {city.name} is next on our list.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            {open[0] && (
              <LinkButton href={`/cleaning/${open[0].slug}`} size="lg">
                Cleaning in {open[0].name}
              </LinkButton>
            )}
            <LinkButton href="/domestic-cleaning" size="lg" variant="outline" className="border-white text-white hover:bg-white hover:text-ink">
              Our services
            </LinkButton>
          </div>
        </div>
      </section>
      <OtherCities current={city.slug} />
    </>
  );
}

function OtherCities({ current }: { current: string }) {
  const cities = useCities().filter((c) => c.slug !== current);
  if (!cities.length) return null;
  return (
    <section className="py-16">
      <div className="container-site">
        <h2 className="mb-5 text-2xl font-extrabold">Where we clean</h2>
        <div className="flex flex-wrap gap-2">
          {cities.map((c) => (
            <LinkButton key={c.slug} href={`/cleaning/${c.slug}`} variant="soft" size="sm">
              {c.open ? `Cleaners in ${c.name}` : `${c.name} · coming soon`}
            </LinkButton>
          ))}
        </div>
      </div>
    </section>
  );
}

const noChanges = () => () => {};

function OpenCityPage({ city }: { city: City }) {
  // ?service= is read in the browser only, so the page itself is sent fully rendered (search engines see all of its text)
  const highlight = useSyncExternalStore(noChanges, () => new URLSearchParams(window.location.search).get("service") ?? "", () => "");
  const services = useActiveServices().filter((s) => s.kind !== "trade");
  const settings = useStore("settings");
  const reviews = useStore("reviews").filter((r) => r.published);
  const pros = useStore("pros")
    .filter((p) => p.status === "approved")
    .slice(0, 4);
  const local = reviews.filter((r) => r.city === city.name);
  const shown = [...local, ...reviews.filter((r) => r.city !== city.name)].slice(0, 3);
  const highlighted = services.find((s) => s.slug === highlight);

  const faqs = [
    { q: `How much does a cleaner cost in ${city.name}?`, a: `Cleaning in ${city.name} costs £17.50 per hour for regular cleaning and £20 per hour for a one-off clean. Deep cleaning is £22 per hour, Airbnb cleaning starts at £39 fixed, and move-in/move-out cleaning is quoted on WhatsApp by property size. You'll see your exact price before booking.` },
    { q: `Which areas of ${city.name} do you cover?`, a: `Our pros cover ${city.areas.join(", ")} and surrounding areas (postcodes ${city.postcodes.slice(0, 6).join(", ")}${city.postcodes.length > 6 ? "…" : ""}).` },
    { q: `How quickly can I get a cleaner in ${city.name}?`, a: `Most ${city.name} customers find a pro available from tomorrow. Same-day cleaning is often available if you book before 2pm.` },
    { q: "Are your cleaners vetted?", a: "Yes. Every pro passes ID, right-to-work, DBS and reference checks before their first job." },
  ];

  return (
    <>
      <section className="relative isolate overflow-hidden">
        <div className="absolute inset-0 -z-10">
          <Photo src={city.image} alt={`${city.name}`} fill priority sizes="100vw" />
          <div className="absolute inset-0 bg-gradient-to-r from-ink/85 via-ink/55 to-ink/20" />
        </div>
        <div className="container-site py-14 lg:py-24">
          <Breadcrumbs light items={[{ href: "/domestic-cleaning", label: "Cleaning" }, { label: city.name }]} />
          <h1 className="mt-6 max-w-3xl text-[2.1rem] leading-[1.05] font-extrabold text-balance text-white sm:text-6xl">{highlighted ? `${highlighted.name} in ${city.name}` : `Domestic cleaners in ${city.name}`}</h1>
          <p className="mt-4 max-w-xl text-lg text-white/90">{city.intro}</p>
          <div className="mt-6 flex flex-wrap gap-3 text-sm font-semibold text-white">
            <span className="flex items-center gap-2 rounded-full bg-white/15 px-4 py-2 backdrop-blur">
              <Users className="size-4 text-sun" /> {city.pros.toLocaleString()} local pros
            </span>
            <span className="flex items-center gap-2 rounded-full bg-white/15 px-4 py-2 backdrop-blur">
              <Star className="size-4 fill-sun text-sun" /> {city.avgRating}/5 average
            </span>
            <span className="flex items-center gap-2 rounded-full bg-white/15 px-4 py-2 backdrop-blur">from £{city.hourlyFrom.toFixed(2)}/hr</span>
          </div>
          <PostcodeSearch defaultService={highlight} className="mt-8 max-w-3xl" />
          <p className="mt-3 text-sm text-white/70">
            We cover {city.postcodes.slice(0, 8).join(", ")}
            {city.postcodes.length > 8 ? " and more" : ""} postcode areas
          </p>
        </div>
      </section>

      <section className="py-16 lg:py-20">
        <div className="container-site">
          <div className="mb-10 flex items-center gap-3 rounded-3xl bg-sun/30 px-5 py-4 text-[15px] font-medium">
            <BadgeCheck className="size-5 shrink-0 text-ink" /> {city.highlight}
          </div>
          <SectionHeading title={`Cleaning services in ${city.name}`} intro="Prices shown are the local starting hourly rate." />
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {services.map((s) => {
              return (
                <div key={s.id} className={cn("flex items-center gap-4 rounded-3xl bg-white p-4 shadow-soft ring-1 ring-line/60 transition", s.slug === highlight && "ring-2 ring-brand")}>
                  <span className="relative size-20 shrink-0 overflow-hidden rounded-2xl">
                    <Photo src={s.image} alt="" fill sizes="80px" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <Link href={serviceHref(s.slug)} className="font-extrabold hover:text-brand">
                      {s.name}
                    </Link>
                    <p className="text-sm text-muted">{priceLabel(s, { from: true })}</p>
                    {isQuoteOnly(s) ? (
                      <a href={whatsappHref(settings.whatsappNumber || settings.supportPhone, quoteMessage(s))} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex items-center gap-1 text-sm font-semibold text-[#128c4a] hover:gap-2">
                        Quote on WhatsApp <ArrowRight className="size-3.5" />
                      </a>
                    ) : (
                      <Link href={bookingHref({ service: s.slug })} className="mt-1 inline-flex items-center gap-1 text-sm font-semibold text-brand hover:gap-2">
                        Book in {city.name} <ArrowRight className="size-3.5" />
                      </Link>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      <section className="bg-cream py-16 lg:py-20">
        <div className="container-site grid gap-12 lg:grid-cols-2">
          <div>
            <SectionHeading title={`Areas we cover in ${city.name}`} className="!mb-6" />
            <div className="flex flex-wrap gap-2">
              {city.areas.map((a) => (
                <span key={a} className="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-sm font-medium shadow-soft">
                  <MapPin className="size-4 text-brand" /> {a}
                </span>
              ))}
            </div>
            <h3 className="mt-10 mb-4 text-2xl font-extrabold">Top-rated local pros</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              {pros.map((p) => (
                <div key={p.id} className="flex items-center gap-3 rounded-2xl bg-white p-3 shadow-soft">
                  <span className="relative size-14 overflow-hidden rounded-full">
                    <ProPhoto pro={p} alt={p.name} sizes="56px" />
                  </span>
                  <div>
                    <p className="font-bold">
                      {p.name.split(" ")[0]} {p.name.split(" ")[1]?.[0]}.
                    </p>
                    <p className="flex items-center gap-1 text-xs text-muted">
                      <Stars value={p.rating} size={12} /> {p.rating.toFixed(2)} · {p.jobs} cleans
                    </p>
                  </div>
                </div>
              ))}
            </div>
            <p className="mt-3 text-xs text-muted">Example profiles. Our team assigns your cleaner after you book.</p>
          </div>
          <div>
            <SectionHeading title={`${city.name} FAQs`} className="!mb-6" />
            <Accordion items={faqs} />
          </div>
        </div>
      </section>

      <section className="py-16 lg:py-20">
        <div className="container-site">
          <SectionHeading title={`Reviews from ${city.name} homes`} />
          <ReviewCarousel reviews={shown} gridClassName="md:grid-cols-3" />
        </div>
      </section>

      <div className="bg-cream-2">
        <HowItWorks id="steps" />
      </div>

      <OtherCities current={city.slug} />
      <CtaBand title={`Book a cleaner in ${city.name}`} />
    </>
  );
}
