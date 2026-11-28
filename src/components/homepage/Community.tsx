"use client";

import { ArrowRight } from "lucide-react";
import { useState } from "react";
import { Button, LinkButton } from "@/components/common/Button";
import { Photo, Reveal } from "@/components/common/ui";
import { IMG, AVATARS } from "@/data/images";
import { useStore } from "@/hooks/useStore";
import { ReviewCarousel } from "@/components/common/ReviewCarousel";

export function Testimonials() {
  const reviews = useStore("reviews").filter((r) => r.published);
  const [count, setCount] = useState(6);
  return (
    <section className="py-20 lg:py-28">
      <div className="container-site">
        <div className="mb-12 grid gap-8 lg:grid-cols-[1fr_auto] lg:items-end">
          <div>
            <h2 className="text-4xl leading-[1.02] font-extrabold sm:text-5xl lg:text-6xl">Over 250,000 sparkling homes</h2>
            <p className="mt-5 flex flex-wrap items-baseline gap-3 text-lg text-ink-soft">
              Our average rating is <span className="font-display text-5xl font-extrabold text-ink">4.9/5</span>
            </p>
            <p className="mt-1 text-lg text-ink-soft">What about you?</p>
          </div>
          <div className="flex items-center gap-4">
            <div className="flex -space-x-3">
              {AVATARS.slice(0, 5).map((a, i) => (
                <span key={a} className="relative size-12 overflow-hidden rounded-full ring-4 ring-white" style={{ zIndex: 5 - i }}>
                  <Photo src={a} alt="" fill sizes="48px" />
                </span>
              ))}
            </div>
            <p className="text-sm text-ink-soft">
              <span className="block font-semibold text-ink">3,100+ vetted pros</span>across London
            </p>
          </div>
        </div>
        <ReviewCarousel reviews={reviews.slice(0, count)} />
        <div className="mt-10 flex flex-wrap justify-center gap-3">
          {count < reviews.length && (
            <Button variant="outline" className="hidden md:inline-flex" onClick={() => setCount((c) => c + 3)}>
              Show more reviews
            </Button>
          )}
          <LinkButton href="/reviews" variant="ghost" iconRight={<ArrowRight className="size-4" />}>
            Read all reviews
          </LinkButton>
        </div>
      </div>
    </section>
  );
}

export function AboutStrip() {
  return (
    <section className="bg-cream">
      <div className="container-site grid items-center gap-10 py-16 lg:grid-cols-2 lg:gap-20 lg:py-20">
        <Reveal className="relative aspect-[3/2] overflow-hidden rounded-3xl">
          <Photo src={IMG.coupleKitchen} alt="Couple cooking together in a tidy kitchen" fill sizes="(max-width: 1024px) 100vw, 600px" />
        </Reveal>
        <Reveal delay={0.1}>
          <h2 className="text-4xl font-extrabold sm:text-5xl">We are Ginnara</h2>
          <ul className="mt-6 space-y-3 text-lg text-ink-soft">
            <li>
              <strong className="text-ink">Giving</strong> everyone more time for what matters.
            </li>
            <li>
              <strong className="text-ink">Championing</strong> the work of home-care professionals.
            </li>
            <li>
              <strong className="text-ink">Building</strong> a fair, sustainable cleaning service.
            </li>
          </ul>
          <p className="mt-6 text-lg text-ink-soft">That&apos;s what gets us up every morning.</p>
          <LinkButton href="/about" variant="outline" className="mt-8">
            Find out more
          </LinkButton>
        </Reveal>
      </div>
    </section>
  );
}
