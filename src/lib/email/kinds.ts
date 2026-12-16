/** Every email the site can send. Shared by the server (sending) and the admin Emails page (on/off switches). */
export const EMAIL_KINDS = [
  { kind: "booking_received", audience: "customer", label: "Booking received", hint: "Right after a customer books" },
  { kind: "cleaner_confirmed", audience: "customer", label: "Cleaner confirmed", hint: "When you assign a cleaner" },
  { kind: "rescheduled", audience: "customer", label: "Booking rescheduled", hint: "When the customer moves a booking" },
  { kind: "hours_changed", audience: "customer", label: "Hours changed", hint: "When a booking gets more (or fewer) hours, with the new price" },
  { kind: "cancelled", audience: "customer", label: "Booking cancelled", hint: "Full refund / partial refund / fee applied / no charge" },
  { kind: "plan_cancelled", audience: "customer", label: "Regular plan cancelled", hint: "With the refund breakdown per cleaning" },
  { kind: "refund_completed", audience: "customer", label: "Refund completed", hint: "When you mark a refund as refunded" },
  { kind: "payment_failed", audience: "customer", label: "Payment failed", hint: "When the card can't be charged — Pay now link and the 4h deadline" },
  { kind: "payment_cancelled", audience: "customer", label: "Cancelled — not paid", hint: "A visit still unpaid 4h before is cancelled (only that visit)" },
  { kind: "reminder", audience: "customer", label: "Reminder the day before", hint: "Includes the vacuum & mop reminder" },
  { kind: "offer", audience: "customer", label: "Offers to subscribers", hint: "A discount code you email from Prices → Discount codes — only to customers who ticked Offers and news" },
  { kind: "pro_app_interview", audience: "pro", label: "Interview booked + reminder", hint: "When the applicant books their video interview, and a reminder the day before" },
  { kind: "pro_app_info", audience: "pro", label: "More information needed", hint: "You asked the applicant for documents or details" },
  { kind: "pro_app_approved", audience: "pro", label: "Application approved", hint: "You approved the applicant" },
  { kind: "pro_app_rejected", audience: "pro", label: "Application rejected", hint: "You rejected the application" },
  { kind: "admin_new_booking", audience: "admin", label: "New booking", hint: "To the admin inbox" },
  { kind: "admin_needs_partner", audience: "admin", label: "Booking needs a cleaner", hint: "After a reschedule releases the cleaner" },
  { kind: "admin_pro_application", audience: "admin", label: "New cleaner application", hint: "To the admin inbox" },
  { kind: "admin_interview", audience: "admin", label: "Cleaner interview booked", hint: "When an applicant books or moves their video interview" },
  { kind: "admin_contact", audience: "admin", label: "New contact message", hint: "To the admin inbox" },
  { kind: "admin_attention", audience: "admin", label: "Needs attention", hint: "Failed refunds, failed payments and plan problems" },
] as const;

export type EmailKind = (typeof EMAIL_KINDS)[number]["kind"] | "password_reset" | "confirm_email" | "applicant_code" | "account_invite" | "test";

export type EmailLogEntry = {
  id: string;
  kind: string;
  toEmail: string;
  subject: string;
  bookingRef?: string;
  status: "sending" | "sent" | "failed" | "skipped";
  error?: string;
  createdAt: string;
};
