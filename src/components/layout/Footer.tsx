"use client";

import { Clock, Mail, MapPin, Phone } from "lucide-react";
import Link from "next/link";
import { Logo } from "./Logo";
import { useActiveServices, useCities, useStore } from "@/hooks/useStore";
import { serviceHref } from "@/lib/routes";

function LinkColumn({ title, links, wide }: { title: string; links: [href: string, label: string][]; wide?: boolean }) {
  return (
    <div className={wide ? "col-span-2 sm:col-span-1" : undefined}>
      <p className="mb-3 text-sm font-bold text-white">{title}</p>
      <ul className={`grid gap-x-8 gap-y-2 text-sm text-white/70 ${wide ? "grid-cols-2 sm:grid-cols-1" : ""}`}>
        {links.map(([href, label]) => (
          <li key={href}>
            <Link className="transition hover:text-white" href={href}>
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Footer() {
  const services = useActiveServices();
  const cities = useCities();
  const settings = useStore("settings");
  const open = cities.filter((c) => c.open).map((c) => c.name);
  const contact = "flex items-center gap-2.5";

  return (
    <footer className="bg-ink text-white">
      <div className="container-site pt-10 pb-24 sm:pb-8 lg:pt-12">
        <div className="grid gap-8 lg:grid-cols-[1.1fr_1.6fr] lg:gap-16">
          {/* Logo above the contact details on phones, beside them from tablet up, so nothing is wider than the screen */}
          <div className="flex flex-col items-start gap-5 sm:flex-row sm:gap-8">
            <Logo light className="rounded-2xl bg-white px-3 py-2" imgClassName="h-12 sm:h-14 lg:h-16" />
            <div className="min-w-0 space-y-2 text-sm break-words text-white/70">
              <p className="mb-3 font-bold text-white">Home and office cleaning</p>
              <a href={`tel:${settings.supportPhone.replace(/\s/g, "")}`} className={`${contact} hover:text-white`}>
                <Phone className="size-4 shrink-0" /> {settings.supportPhone}
              </a>
              <a href={`mailto:${settings.supportEmail}`} className={`${contact} hover:text-white`}>
                <Mail className="size-4 shrink-0" /> {settings.supportEmail}
              </a>
              <p className={contact}>
                <Clock className="size-4 shrink-0" /> {settings.openingHours || "Mon–Sat, 8am–8pm"}
              </p>
              {open.length > 0 && (
                <p className={contact}>
                  <MapPin className="size-4 shrink-0" /> {open.join(", ")}
                  {open.length < cities.length && ". More cities coming soon"}
                </p>
              )}
            </div>
          </div>
          <nav aria-label="Footer" className="grid grid-cols-2 gap-x-8 gap-y-7 sm:grid-cols-3">
            <LinkColumn title="Services" links={[...services.slice(0, 5).map((s): [string, string] => [serviceHref(s.slug), s.name.replace(" Cleaning", "")]), ["/domestic-cleaning", "All services"]]} />
            <LinkColumn
              title="Company"
              links={[
                ["/about", "About us"],
                ["/how-it-works", "How it works"],
                ["/reviews", "Reviews"],
                ["/blog", "The mag"],
                ["/become-a-pro", "Become a pro"],
              ]}
            />
            <LinkColumn
              title="Help"
              wide
              links={[
                ["/help", "Help centre"],
                ["/faq", "FAQs"],
                ["/contact", "Contact us"],
                ["/account", "My account"],
              ]}
            />
          </nav>
        </div>

        <div className="mt-8 flex flex-col gap-3 border-t border-white/10 pt-5 text-[13px] text-white/60 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:pr-16 2xl:pr-0">
          <p>© {new Date().getFullYear()} Ginnara Cleaning Service</p>
          <p className="flex gap-5">
            {[
              ["/terms", "Terms"],
              ["/privacy", "Privacy"],
              ["/cookies", "Cookies"],
            ].map(([href, label]) => (
              <Link key={href} href={href} className="hover:text-white">
                {label}
              </Link>
            ))}
          </p>
          <p>
            Powered by{" "}
            <a href="https://www.noortechnolab.online/" target="_blank" rel="noopener noreferrer" className="font-semibold text-white/85 underline-offset-4 hover:text-white hover:underline">
              Noor Technolab
            </a>
          </p>
        </div>
      </div>
    </footer>
  );
}
