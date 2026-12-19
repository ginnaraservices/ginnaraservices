export type ServiceKind = "cleaning" | "ironing" | "trade";

/** Fixed-price option chosen by property size (e.g. Airbnb turnovers) */
export interface ServicePackageOption {
  id: string;
  label: string;
  price: number;
  /** Typical time on site, used for scheduling */
  hours: number;
}

export interface ServiceExtra {
  id: string;
  label: string;
  price: number;
  description?: string;
}

export interface Service {
  id: string;
  slug: string;
  name: string;
  kind: ServiceKind;
  tagline: string;
  short: string;
  description: string;
  image: string;
  accent: string;
  hourlyRate: number;
  minHours: number;
  hoursMultiplier: number;
  popular: boolean;
  active: boolean;
  features: string[];
  includes: string[];
  extras: string[];
  allowsFrequency: boolean;
  sameDay?: boolean;
  /** ServiceCategory id */
  category?: string;
  /** Hourly rate for one-off visits; hourlyRate is then the regular (recurring) rate */
  oneOffRate?: number;
  /** Fixed prices by property size instead of an hourly price */
  packages?: ServicePackageOption[];
  /** "quote": no online booking — customers contact us on WhatsApp / phone */
  bookingMode?: "online" | "quote";
  /** Small print shown with the price */
  priceNote?: string;
}

export interface Address {
  id: string;
  label: string;
  postcode: string;
  street: string;
  city: string;
  unit: string;
}

export type Frequency = "once" | "weekly" | "fortnightly" | "monthly";
export type PropertyType = "flat" | "house" | "studio" | "maisonette";

export interface BookingOptions {
  bedrooms: number;
  bathrooms: number;
  propertyType: PropertyType;
  hours: number;
  extras: string[];
  frequency: Frequency;
  supplies: boolean;
  pets: boolean;
  access: "home" | "keys" | "concierge";
  /** Chosen fixed-price option for services with packages */
  packageId?: string;
  /** Weekly plans only: 2 or 3 cleanings a week, each on its own day (a linked weekly plan per day) */
  perWeek?: 2 | 3;
}

export interface PriceBreakdown {
  hours: number;
  rate: number;
  base: number;
  extrasTotal: number;
  extrasLines: { label: string; price: number }[];
  suppliesFee: number;
  frequencyDiscount: number;
  serviceFee: number;
  couponCode?: string;
  couponDiscount: number;
  total: number;
  /** Set when the price is a fixed package rather than hours × rate */
  packageLabel?: string;
}

export type BookingStatus = "pending" | "confirmed" | "completed" | "cancelled";

export interface Booking {
  ref: string;
  serviceId: string;
  serviceName: string;
  options: BookingOptions;
  address: Omit<Address, "id" | "label">;
  date: string; // YYYY-MM-DD
  time: string; // HH:MM
  customer: { name: string; email: string; phone: string };
  notes: string;
  pricing: PriceBreakdown;
  status: BookingStatus;
  customerId?: string;
  proId?: string;
  declinedBy?: string[];
  /** Extra start times the customer is also available for on the same day */
  altTimes?: string[];
  forWhom?: "me" | "loved";
  recipient?: { name: string; phone: string };
  parking?: boolean;
  accessNotes?: string;
  paymentMethod?: "card" | "paypal";
  paymentStatus?: PaymentStatus;
  refundedAt?: string;
  createdAt: string;
  cancelledAt?: string;
  /** Set when the customer cancels: share of the price refunded under the cancellation policy */
  refundPct?: number;
  refundAmount?: number;
  cancellationFee?: number;
  /** Set when the customer moves the booking to a new date/time */
  rescheduledAt?: string;
  rescheduledFrom?: { date: string; time: string };
  /** Money actually collected for this booking/visit (charged ~24h before the clean) */
  payment?: {
    amountPence: number;
    chargedAt?: string;
    provider: "demo" | "stripe";
    failureReason?: string;
    /** Stripe PaymentIntent that collected the money */
    intentId?: string;
    /** Charge attempt number — part of the Stripe idempotency key, so a retry never charges twice */
    attempt?: number;
    /** When the charge job started taking this payment (paymentStatus "processing") */
    claimedAt?: string;
    /** The bank wants the customer to confirm the payment themselves */
    needsAction?: boolean;
    /** Automatic attempts in the current payment cycle (reset when an unpaid booking is moved later) — drives the retry schedule */
    tries?: number;
    /** "initial": paid at checkout / when booked; "recurring": charged automatically 24h before */
    kind?: "initial" | "recurring";
  };
  /** The customer agreed their saved card is charged automatically for later visits (when, and the exact wording) */
  consent?: { at: string; text: string };
  /** "stripe": the saved card is charged through Stripe. Missing on bookings made before Stripe (demo payments). */
  billing?: "stripe" | "demo";
  /** The card that will be charged, e.g. "Visa •••• 4242" (display only — the server always uses the card saved in Stripe) */
  card?: string;
  /** Booked by the admin and the customer hasn't added a card yet */
  cardMissing?: boolean;
  /** Refund owed after a cancellation — tracked separately from the booking and payment status */
  refund?: { id?: string; status: RefundStatus; pct: number; amountPence: number; feePence: number; provider: "manual" | "stripe"; providerRef?: string; failureReason?: string; completedAt?: string; attempts?: number };
  /** Who cancelled, how and when */
  cancellation?: { at: string; by: CancelledBy; byName?: string; type: CancellationType; reason?: string; hoursBefore: number; prevStatus: BookingStatus; prevProId?: string; fullRefundOverride?: boolean; feeUncollected?: boolean; reasonCode?: "payment_not_received_before_cutoff" };
  /** Set on each visit of a repeat (weekly / fortnightly / monthly) booking */
  series?: {
    id: string;
    index: number;
    frequency: Frequency;
    /** 2 or 3 times a week: the linked plans (one per day) share this group id */
    groupId?: string;
    perWeek?: number;
    /** First booking of a 2–3 times a week plan: every cleaning day, e.g. "Monday 09:00" */
    days?: string[];
  };
  /** How many times the customer has moved this booking, and their last reason */
  rescheduleCount?: number;
  /** Length changed after booking (Change hours) */
  hoursChangedAt?: string;
  hoursChangedFrom?: number;
  /** Extra card payments on top of `payment` — e.g. the customer added hours and paid only the extra time */
  extraPayments?: { intentId: string; amountPence: number; chargedAt: string; note?: string }[];
  /** Money given back from this booking's card payments, per payment (hours reduced, cancellation refund) */
  refundedParts?: { key: string; intentId: string; amountPence: number; refundId: string; at: string }[];
  lastRescheduleReason?: string;
  /** Customer confirmed they'll provide a vacuum cleaner and mop */
  equipmentConfirmed?: boolean;
  /** Every start time the customer said they can do (kept after a partner is assigned) */
  requestedTimes?: string[];
  /** When the admin assigned the partner */
  assignedAt?: string;
}

/** A repeat booking: the rule that creates its visits. Each visit is its own Booking (with `series`). */
export interface BookingSeries {
  id: string;
  customerId: string;
  frequency: Exclude<Frequency, "once">;
  /** Visit number `anchorIndex` falls on `anchorDate`; the others are every `frequency` from there */
  anchorDate: string;
  anchorIndex: number;
  time: string;
  /** Highest visit number created so far */
  lastIndex: number;
  /** 2 or 3 times a week: one plan per day, linked by this id (the first day's plan id) */
  groupId?: string;
  perWeek?: number;
  active: boolean;
  /** The regular partner, used for newly created visits when they're free */
  proId?: string;
  /** Visit details copied to each new visit (price without the first-visit coupon) */
  template: Omit<Booking, "ref" | "date" | "time" | "status" | "proId" | "assignedAt" | "series" | "createdAt">;
  createdAt: string;
  endedAt?: string;
  cancelledBy?: CancelledBy;
  cancelledByName?: string;
  cancelReason?: string;
}

/** One entry in a booking's change history (reschedules and partner changes) */
export interface BookingEvent {
  id: string;
  bookingRef: string;
  kind: "rescheduled" | "assigned" | "reassigned" | "unassigned" | "cancelled" | "charged" | "refund_updated";
  prevDate?: string;
  prevTime?: string;
  newDate?: string;
  newTime?: string;
  prevProId?: string;
  newProId?: string;
  /** What happened to the partner: kept, removed (back to the queue), replaced, newly assigned */
  partnerOutcome?: "retained" | "removed" | "replaced" | "assigned" | "none";
  reason?: string;
  actorId?: string;
  actorRole?: string;
  actorName?: string;
  details?: Record<string, unknown>;
  createdAt: string;
}

/** One refund record (one per cancelled booking at most) */
export interface RefundRecord {
  id: string;
  bookingRef: string;
  customerId?: string;
  seriesId?: string;
  originalPence: number;
  refundPct: number;
  amountPence: number;
  feePence: number;
  currency: string;
  status: Exclude<RefundStatus, "not_applicable">;
  provider: string;
  providerRefundId?: string;
  failureReason?: string;
  policy?: string;
  hoursBefore?: number;
  reason?: string;
  cancelledBy?: string;
  attempts: number;
  initiatedAt: string;
  completedAt?: string;
}

/** A message for a cleaning partner (e.g. a job was cancelled) */
export interface PartnerNotice {
  id: string;
  title: string;
  body: string;
  bookingRef?: string;
  createdAt: string;
  read: boolean;
}

export interface Customer {
  id: string;
  name: string;
  title?: "Ms/Mrs" | "Mr";
  firstName?: string;
  lastName?: string;
  email: string;
  password: string;
  phone: string;
  addresses: Address[];
  createdAt: string;
  marketing: boolean;
  /** Day-before reminder emails (kept under its old name so saved accounts keep working) */
  smsReminders: boolean;
  /** Stripe customer for saved cards. Customers can edit their own row, so the server re-checks it with Stripe before every use. */
  stripeCustomerId?: string;
  /** Saved card, display only */
  card?: { brand: string; last4: string; expMonth: number; expYear: number };
  status: "active" | "suspended";
  /** Private admin notes */
  notes?: string;
}

export type ProStatus = "pending" | "approved" | "rejected";

export interface Pro {
  id: string;
  name: string;
  email: string;
  password: string;
  phone: string;
  postcode: string;
  services: string[];
  experience: string;
  qualifications: string;
  availability: string[]; // weekdays
  blockedDates: string[];
  avatar: string;
  bio: string;
  rating: number;
  jobs: number;
  status: ProStatus;
  createdAt: string;
  /** Last simulated payout (Admin → Professionals) */
  lastPayoutAt?: string;
}

export interface Review {
  id: string;
  name: string;
  rating: number;
  title: string;
  text: string;
  service: string;
  city: string;
  date: string;
  proName: string;
  proId?: string;
  /** The customer who wrote it (set for reviews submitted from an account) */
  customerId?: string;
  published: boolean;
}

export interface Coupon {
  id: string;
  code: string;
  type: "percent" | "fixed";
  value: number;
  description: string;
  minSpend: number;
  active: boolean;
  uses: number;
}

export interface ContactMessage {
  id: string;
  name: string;
  email: string;
  topic: string;
  message: string;
  createdAt: string;
  status: "new" | "read" | "replied" | "closed";
  type?: "contact" | "quote" | "newsletter";
  phone?: string;
  notes?: { at: string; by: string; text: string }[];
}

export interface SiteContent {
  announcement: string;
  announcementOn: boolean;
  heroTitle: string;
  heroSubtitle: string;
}

export interface SiteSettings {
  /** Number customers message for quotes (WhatsApp) */
  whatsappNumber: string;
  serviceFee: number;
  weeklyDiscount: number;
  fortnightlyDiscount: number;
  monthlyDiscount: number;
  /** Cleaning products brought by the pro, charged per hour */
  suppliesPerHour: number;
  supportEmail: string;
  supportPhone: string;
  businessName?: string;
  website?: string;
  address?: string;
  openingHours?: string;
}

export interface Session {
  customerId?: string;
  proId?: string;
  /** Signed-in admin user id (demo) */
  adminId?: string;
}

export interface City {
  slug: string;
  name: string;
  region: string;
  image: string;
  pros: number;
  avgRating: number;
  hourlyFrom: number;
  postcodes: string[];
  areas: string[];
  intro: string;
  highlight: string;
}

export interface BlogPost {
  slug: string;
  title: string;
  excerpt: string;
  category: string;
  image: string;
  author: string;
  date: string;
  readMins: number;
  body: { heading?: string; text: string; list?: string[] }[];
  published?: boolean;
}

export interface Faq {
  id?: string;
  q: string;
  a: string;
  category: string;
}

/** authorised = card saved, not charged yet (charged 24h before the clean); voided = cancelled before any charge */
/** authorised = not due yet (charged 24h before); requires_action = the bank wants the customer to confirm;
 *  expired = never paid, the visit was cancelled at the 4-hour cutoff */
export type PaymentStatus = "authorised" | "processing" | "paid" | "failed" | "requires_action" | "expired" | "partially_refunded" | "refunded" | "voided";
export type RefundStatus = "not_applicable" | "pending" | "processing" | "completed" | "failed";
export type CancelledBy = "customer" | "admin" | "system";
/** one_off = a single booking; single_visit = one visit of a repeat plan; plan = the whole repeat plan was stopped */
export type CancellationType = "one_off" | "single_visit" | "plan";

export interface ServiceCategory {
  id: string;
  name: string;
  description: string;
  color: string;
}

export interface Location {
  id: string;
  slug: string;
  name: string;
  region: string;
  /** Postcode-area letters (fallback when the official area isn't set or postcodes.io is unavailable) */
  postcodes: string[];
  active: boolean;
  /** Official area from postcodes.io — e.g. regions ["London"] or districts ["Manchester", "Salford"] */
  regions?: string[];
  districts?: string[];
}

export interface ServicePackage {
  id: string;
  name: string;
  serviceId: string;
  sessions: number;
  hoursPerSession: number;
  discountPct: number;
  description: string;
  active: boolean;
}

export type AdminRole = "owner" | "manager" | "staff";

export interface AdminUser {
  id: string;
  name: string;
  email: string;
  password: string;
  role: AdminRole;
  active: boolean;
  createdAt: string;
  lastLoginAt?: string;
}

export interface ActivityEntry {
  id: string;
  at: string;
  actorId: string;
  actorName: string;
  category: string;
  action: string;
  target?: string;
}

export interface AppNotification {
  id: string;
  type: "booking" | "enquiry" | "pro" | "review" | "customer" | "payment" | "system";
  title: string;
  body: string;
  createdAt: string;
  read: boolean;
  /** admin section to open */
  section?: string;
}
