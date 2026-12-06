-- =====================================================================
-- Card payments (Stripe).
-- - payments: one row per Stripe PaymentIntent (first payment at checkout, each automatic visit charge,
--   "Pay now" after a failure, cancellation fees). The booking itself keeps a copy of its current payment.
-- - payment_attempts: every charge attempt with Stripe's result (audit + retry schedule)
-- - stripe_events: webhook deliveries already handled (Stripe may send the same event more than once)
-- Card numbers are NEVER stored here — only Stripe ids and the card brand / last 4 digits for display.
-- Run once in Supabase → SQL Editor (safe to re-run).
-- =====================================================================

create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  -- Empty while a checkout payment is waiting for the booking to be created
  booking_ref text references public.bookings (id) on delete cascade,
  customer_id text not null,
  series_id text,
  kind text not null check (kind in ('initial', 'recurring', 'pay_now', 'fee')),
  status text not null check (status in ('requires_payment', 'processing', 'succeeded', 'failed', 'requires_action', 'canceled', 'refunded', 'partially_refunded')),
  amount_pence integer not null check (amount_pence > 0),
  currency text not null default 'gbp',
  stripe_payment_intent_id text,
  stripe_customer_id text,
  stripe_payment_method_id text,
  card_label text,
  attempt integer,
  failure_code text,
  failure_message text,
  -- Checkout only: the booking details the customer paid for, and their consent to future automatic charges
  checkout jsonb,
  consent jsonb,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- A Stripe payment is recorded once, however many times the job or webhook runs
create unique index if not exists payments_intent_unique on public.payments (stripe_payment_intent_id);
create index if not exists payments_booking_idx on public.payments (booking_ref);
create index if not exists payments_customer_idx on public.payments (customer_id, created_at desc);
create index if not exists payments_status_idx on public.payments (status);

create table if not exists public.payment_attempts (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid references public.payments (id) on delete cascade,
  booking_ref text not null references public.bookings (id) on delete cascade,
  customer_id text,
  kind text not null default 'recurring',
  attempt_no integer not null check (attempt_no > 0),
  stripe_payment_intent_id text,
  status text not null check (status in ('succeeded', 'failed', 'requires_action', 'processing')),
  failure_code text,
  failure_message text,
  requires_action boolean not null default false,
  created_at timestamptz not null default now()
);
-- Attempt N of a booking is recorded once (a repeated job can't add it twice)
create unique index if not exists payment_attempts_once on public.payment_attempts (booking_ref, kind, attempt_no);

create table if not exists public.stripe_events (
  id text primary key,
  type text not null,
  received_at timestamptz not null default now()
);

-- Keep updated_at current
create or replace function public.touch_updated_at() returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists payments_touch on public.payments;
create trigger payments_touch before update on public.payments for each row execute function public.touch_updated_at();

-- Customers read only their own payments; staff read all. Only the server (service role) writes.
alter table public.payments enable row level security;
alter table public.payment_attempts enable row level security;
alter table public.stripe_events enable row level security;
drop policy if exists "payments: own or staff" on public.payments;
create policy "payments: own or staff" on public.payments
  for select to authenticated using (customer_id = auth.uid()::text or public.is_staff());
drop policy if exists "payment_attempts: own or staff" on public.payment_attempts;
create policy "payment_attempts: own or staff" on public.payment_attempts
  for select to authenticated using (customer_id = auth.uid()::text or public.is_staff());
revoke all on public.payments, public.payment_attempts, public.stripe_events from anon;
grant select on public.payments, public.payment_attempts to authenticated;
grant all on public.payments, public.payment_attempts, public.stripe_events to service_role;
