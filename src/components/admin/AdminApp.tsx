"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { AnimatePresence, motion } from "framer-motion";
import { Bell, CalendarDays, CreditCard, ExternalLink, FileText, Inbox, LayoutDashboard, Lock, Mail, PoundSterling, Repeat, Settings, ShieldCheck, UserCog, Users, Volume2, VolumeX } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { Button } from "@/components/common/Button";
import { Input } from "@/components/common/Field";
import { PasswordInput } from "@/components/common/PasswordInput";
import { useToast } from "@/components/common/Toast";
import { PillTabs, Spinner } from "@/components/common/ui";
import { DashboardShell, type NavItem } from "@/components/dashboard/DashboardShell";
import { LogoMark } from "@/components/layout/Logo";
import { useHydrated, useSession, useStore } from "@/hooks/useStore";
import { canAccess, logActivity, ROLE_LABEL, type AdminSection } from "@/lib/admin";
import { loginAdmin, logoutAdmin } from "@/lib/auth";
import { update } from "@/lib/storage";
import { loginSchema, type LoginValues } from "@/lib/validation";
import { cn, formatDateTime, initials } from "@/lib/utils";
import { needsPartner } from "@/lib/assign";
import { topUpAllSeriesAction } from "@/lib/actions/admin";
import { Dashboard } from "./Dashboard";
import { BookingsAdmin, type BookingFocus } from "./BookingsAdmin";
import { CustomersAdmin } from "./CustomersAdmin";
import { ProsAdmin } from "./ProsAdmin";
import { ServicesAdmin } from "./ServicesAdmin";
import { LocationsAdmin } from "./LocationsAdmin";
import { PricingAdmin } from "./PricingAdmin";
import { CouponsAdmin } from "./CouponsAdmin";
import { PaymentsAdmin } from "./PaymentsAdmin";
import { ReviewsAdmin } from "./ReviewsAdmin";
import { ReportsAdmin } from "./ReportsAdmin";
import { ContentAdmin } from "./ContentAdmin";
import { BlogAdmin } from "./BlogAdmin";
import { EnquiriesAdmin } from "./EnquiriesAdmin";
import { NotificationsAdmin } from "./NotificationsAdmin";
import { AdminUsersAdmin } from "./AdminUsersAdmin";
import { SettingsAdmin } from "./SettingsAdmin";
import { ActivityAdmin } from "./ActivityAdmin";
import { CancellationsAdmin } from "./CancellationsAdmin";
import { PlansAdmin } from "./PlansAdmin";
import { EmailsAdmin } from "./EmailsAdmin";
import { useNotificationSound } from "./useNotificationSound";
import { ApplicationsAdmin, ApplicationSetupAdmin } from "./ApplicationsAdmin";

export type AdminTab = AdminSection;

const SECTION_DESCRIPTIONS: Record<AdminSection, string> = {
  dashboard: "Today at a glance",
  bookings: "All cleans, calendar and assignments",
  cancellations: "Cancelled bookings, refunds and fees",
  emails: "Emails to customers and the admin inbox",
  plans: "Weekly and fortnightly cleaning plans",
  customers: "Customer accounts and history",
  pros: "Cleaners, approvals and payouts",
  applications: "Become a Pro applications: documents, quiz and review",
  appsetup: "Quiz questions, pass mark and required documents",
  services: "Services and categories shown on the website",
  locations: "Cities and postcode areas you cover",
  pricing: "Rates, extras, discounts and packages",
  coupons: "Discount codes",
  payments: "Payments, refunds and payouts",
  reviews: "Moderate reviews and ratings",
  reports: "Revenue and performance",
  content: "Homepage text, FAQs and contact details",
  blog: "Articles on The mag",
  enquiries: "Contact messages, quotes and sign-ups",
  notifications: "New bookings, enquiries and sign-ups",
  admins: "Who can access this panel",
  settings: "Business and system settings",
  activity: "Audit trail of admin actions",
};

const MENU: { label: string; icon: NavItem<AdminSection>["icon"]; pages: { key: AdminSection; label: string }[] }[] = [
  { label: "Dashboard", icon: LayoutDashboard, pages: [{ key: "dashboard", label: "Dashboard" }] },
  {
    label: "Bookings",
    icon: CalendarDays,
    pages: [
      { key: "bookings", label: "All bookings" },
      { key: "plans", label: "Regular plans" },
      { key: "cancellations", label: "Cancellations & refunds" },
    ],
  },
  { label: "Customers", icon: Users, pages: [{ key: "customers", label: "Customers" }] },
  { label: "Cleaners", icon: UserCog, pages: [{ key: "pros", label: "Cleaners" }, { key: "applications", label: "Applications" }, { key: "appsetup", label: "Quiz & documents" }] },
  { label: "Enquiries", icon: Inbox, pages: [{ key: "enquiries", label: "Enquiries" }] },
  {
    label: "Payments",
    icon: CreditCard,
    pages: [
      { key: "payments", label: "Payments" },
      { key: "reports", label: "Reports" },
    ],
  },
  {
    label: "Prices",
    icon: PoundSterling,
    pages: [
      { key: "pricing", label: "Prices & extras" },
      { key: "coupons", label: "Discount codes" },
    ],
  },
  {
    label: "Website",
    icon: FileText,
    pages: [
      { key: "content", label: "Pages" },
      { key: "services", label: "Services" },
      { key: "locations", label: "Locations" },
      { key: "blog", label: "Blog" },
      { key: "reviews", label: "Reviews" },
    ],
  },
  {
    label: "Settings",
    icon: Settings,
    pages: [
      { key: "settings", label: "Settings" },
      { key: "emails", label: "Emails" },
      { key: "notifications", label: "Notifications" },
      { key: "admins", label: "Admin users" },
      { key: "activity", label: "Activity log" },
    ],
  },
];

/* ---------------- Login ---------------- */
function AdminLogin() {
  const { success } = useToast();
  const [err, setErr] = useState("");
  const { register, handleSubmit, formState } = useForm<LoginValues>({ resolver: zodResolver(loginSchema) });
  return (
    <div className="grid min-h-dvh place-items-center bg-[#0f1f3d] px-4 py-10">
      <div className="w-full max-w-md rounded-[28px] bg-white p-7 shadow-lift sm:p-9">
        <div className="flex items-center gap-3">
          <LogoMark className="h-16 w-auto" />
          <div>
            <p className="font-display text-xl leading-tight font-extrabold">Ginnara Admin</p>
            <p className="text-sm text-muted">Manage your business</p>
          </div>
        </div>
        <h1 className="mt-7 flex items-center gap-2 text-2xl font-extrabold">
          <ShieldCheck className="size-6 text-brand" /> Sign in to the admin panel
        </h1>
        <form
          noValidate
          className="mt-6 space-y-4"
          onSubmit={handleSubmit(async (v) => {
            setErr("");
            const res = await loginAdmin(v.email, v.password);
            if (!res.ok) return setErr(res.error);
            logActivity("Auth", "Signed in to the admin panel");
            success(`Welcome, ${res.name.split(" ")[0]}`);
          })}
        >
          <Input label="Email" type="email" leading={<Mail className="size-4" />} error={formState.errors.email?.message} {...register("email")} />
          <PasswordInput label="Password" leading={<Lock className="size-4" />} error={formState.errors.password?.message} {...register("password")} />
          {err && <p className="rounded-2xl bg-danger/10 px-4 py-3 text-sm font-medium text-danger">{err}</p>}
          <Button type="submit" size="lg" className="w-full" loading={formState.isSubmitting}>
            Sign in
          </Button>
        </form>
        <p className="mt-6 text-center text-xs text-muted">Admin access only. Accounts are created by the owner in Settings → Admin users.</p>
        <Link href="/" className="mt-4 block text-center text-sm font-semibold text-ink-soft hover:text-ink">
          ← Back to website
        </Link>
      </div>
    </div>
  );
}

/* ---------------- Notifications bell ---------------- */
function Bell_({ onOpen }: { onOpen: (s: AdminSection) => void }) {
  const notifications = useStore("notifications");
  const sound = useNotificationSound();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const unread = notifications.filter((n) => !n.read).length;
  useEffect(() => {
    const close = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);
  return (
    <div className="relative" ref={ref}>
      <button aria-label={`Notifications (${unread} unread)`} onClick={() => setOpen((o) => !o)} className="relative grid size-11 place-items-center rounded-full bg-cream hover:bg-[#f2e2cf]">
        <Bell className="size-5" />
        {unread > 0 && <span className="absolute -top-0.5 -right-0.5 grid min-w-5 place-items-center rounded-full bg-danger px-1 text-[11px] font-bold text-white">{unread}</span>}
      </button>
      <AnimatePresence>
        {open && (
          <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 6 }} className="absolute top-13 right-0 z-50 w-[min(360px,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-line bg-white shadow-lift">
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
              <p className="font-extrabold">Notifications</p>
              <button type="button" aria-pressed={sound.on} onClick={sound.toggle} className="ml-auto mr-4 flex items-center gap-1 text-xs font-semibold text-ink-soft hover:text-ink">
                {sound.on ? <Volume2 className="size-4" /> : <VolumeX className="size-4" />} Sound {sound.on ? "on" : "off"}
              </button>
              <button className="text-xs font-semibold text-brand hover:underline" onClick={() => update("notifications", (xs) => xs.map((n) => ({ ...n, read: true })))}>
                Mark all read
              </button>
            </div>
            <ul className="max-h-96 divide-y divide-line overflow-y-auto">
              {notifications.slice(0, 8).map((n) => (
                <li key={n.id}>
                  <button
                    onClick={() => {
                      update("notifications", (xs) => xs.map((x) => (x.id === n.id ? { ...x, read: true } : x)));
                      if (n.section) onOpen(n.section as AdminSection);
                      setOpen(false);
                    }}
                    className={cn("flex w-full gap-3 px-4 py-3 text-left hover:bg-cream-2", !n.read && "bg-brand/5")}
                  >
                    <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", n.read ? "bg-transparent" : "bg-brand")} />
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold">{n.title}</span>
                      <span className="block text-xs text-ink-soft">{n.body}</span>
                      <span className="block text-[11px] text-muted">{formatDateTime(n.createdAt)}</span>
                    </span>
                  </button>
                </li>
              ))}
              {notifications.length === 0 && <li className="px-4 py-6 text-center text-sm text-muted">No notifications</li>}
            </ul>
            <button
              onClick={() => {
                onOpen("notifications");
                setOpen(false);
              }}
              className="w-full border-t border-line py-3 text-sm font-semibold hover:bg-cream-2"
            >
              View all notifications
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/* ---------------- App ---------------- */
export function AdminApp() {
  const hydrated = useHydrated();
  const session = useSession();
  const admins = useStore("admins");
  const pros = useStore("pros");
  const bookings = useStore("bookings");
  const reviews = useStore("reviews");
  const contacts = useStore("contacts");
  const notifications = useStore("notifications");
  const [tab, setTabState] = useState<AdminSection>("dashboard");
  const [focus, setFocus] = useState<BookingFocus>();
  const { info } = useToast();
  const me = admins.find((a) => a.id === session.adminId && a.active);

  // Keep the open section in the URL hash so refreshes stay put
  useEffect(() => {
    const read = () => {
      const h = window.location.hash.slice(1) as AdminSection;
      if (h && h in SECTION_DESCRIPTIONS) setTabState(h);
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  // Repeat bookings: create the next visits that are now within the booking horizon
  const meId = me?.id;
  useEffect(() => {
    if (meId) void topUpAllSeriesAction();
  }, [meId]);
  const setTab = (t: AdminSection, open?: BookingFocus) => {
    setTabState(t);
    setFocus(open);
    history.replaceState(null, "", `#${t}`);
    window.scrollTo({ top: 0 });
  };

  if (!hydrated) return <Spinner label="Loading admin" />;
  if (!me) return <AdminLogin />;

  const badges: Partial<Record<AdminSection, number>> = {
    bookings: bookings.filter(needsPartner).length,
    cancellations: bookings.filter((b) => b.refund?.status === "pending" || b.refund?.status === "failed").length,
    pros: pros.filter((p) => p.status === "pending").length,
    reviews: reviews.filter((r) => !r.published).length,
    enquiries: contacts.filter((c) => c.status === "new").length,
    notifications: notifications.filter((n) => !n.read).length,
  };
  const active = canAccess(me.role, tab) ? tab : "dashboard";
  // Each menu item opens its first page; the other pages of the group are tabs at the top
  const groups = MENU.map((g) => ({ ...g, pages: g.pages.filter((p) => canAccess(me.role, p.key)) })).filter((g) => g.pages.length);
  const group = groups.find((g) => g.pages.some((p) => p.key === active)) ?? groups[0];
  const nav: NavItem<AdminSection>[] = groups.map((g) => ({
    key: g.pages[0].key,
    label: g.pages.length === 1 ? g.pages[0].label : g.label,
    icon: g.icon,
    // Unread notifications already show on the bell
    badge: g.pages.reduce((n, p) => n + (p.key === "notifications" ? 0 : (badges[p.key] ?? 0)), 0),
  }));

  return (
    <DashboardShell
      nav={nav}
      active={group.pages[0].key}
      onChange={setTab}
      title=""
      subtitle={SECTION_DESCRIPTIONS[active]}
      brand={
        // The logo is wide, so it gets the full sidebar width with the "Admin panel" label underneath
        <Link href="/admin#dashboard" onClick={() => setTab("dashboard")} aria-label="Ginnara admin — dashboard" className="block min-w-0 flex-1">
          <span className="flex items-center justify-center px-1">
            <LogoMark onDark className="h-16 w-auto max-w-full" />
          </span>
          <span className="mt-2.5 flex items-center justify-center gap-2 text-[11px] font-bold tracking-[0.18em] text-white/60 uppercase">
            <span className="h-px w-5 bg-white/20" />
            Admin panel
            <span className="h-px w-5 bg-white/20" />
          </span>
        </Link>
      }
      user={{
        name: me.name,
        email: `${ROLE_LABEL[me.role]} · ${me.email}`,
        avatar: <span className="grid size-10 shrink-0 place-items-center rounded-full bg-brand text-sm font-bold text-white">{initials(me.name)}</span>,
      }}
      onLogout={() => {
        logActivity("Auth", "Signed out of the admin panel");
        logoutAdmin();
        info("Signed out of admin");
      }}
      topRight={
        <>
          <span className="hidden rounded-full bg-ink px-3 py-1.5 text-xs font-bold text-white md:inline">{ROLE_LABEL[me.role]}</span>
          <Bell_ onOpen={setTab} />
          <Link href="/" target="_blank" className="hidden items-center gap-1.5 rounded-full bg-cream px-4 py-2.5 text-sm font-semibold hover:bg-[#f2e2cf] sm:inline-flex">
            View site <ExternalLink className="size-4" />
          </Link>
        </>
      }
    >
      {group.pages.length > 1 && <PillTabs className="mb-5" value={active} onChange={setTab} tabs={group.pages.map((p) => ({ value: p.key, label: p.label, count: badges[p.key] || undefined }))} />}
      {active === "dashboard" && <Dashboard go={setTab} role={me.role} />}
      {active === "bookings" && <BookingsAdmin focus={focus} />}
      {active === "cancellations" && <CancellationsAdmin />}
      {active === "plans" && <PlansAdmin />}
      {active === "emails" && <EmailsAdmin />}
      {active === "customers" && <CustomersAdmin />}
      {active === "pros" && <ProsAdmin />}
      {active === "applications" && <ApplicationsAdmin role={me.role} />}
      {active === "appsetup" && <ApplicationSetupAdmin />}
      {active === "services" && <ServicesAdmin />}
      {active === "locations" && <LocationsAdmin />}
      {active === "pricing" && <PricingAdmin />}
      {active === "coupons" && <CouponsAdmin />}
      {active === "payments" && <PaymentsAdmin />}
      {active === "reviews" && <ReviewsAdmin />}
      {active === "reports" && <ReportsAdmin />}
      {active === "content" && <ContentAdmin />}
      {active === "blog" && <BlogAdmin />}
      {active === "enquiries" && <EnquiriesAdmin />}
      {active === "notifications" && <NotificationsAdmin onOpen={setTab} />}
      {active === "admins" && <AdminUsersAdmin />}
      {active === "settings" && <SettingsAdmin />}
      {active === "activity" && <ActivityAdmin />}
    </DashboardShell>
  );
}
