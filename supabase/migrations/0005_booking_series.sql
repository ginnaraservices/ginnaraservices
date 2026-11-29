-- =====================================================================
-- Repeat bookings (weekly / fortnightly / monthly): one "series" + one booking row per visit,
-- so a customer can reschedule or cancel a single visit, or this and all future visits.
-- Run once in Supabase → SQL Editor (safe to re-run).
-- =====================================================================

create table if not exists public.booking_series (
  id text primary key,
  data jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.booking_series add column if not exists customer_id text generated always as (data ->> 'customerId') stored;
alter table public.booking_series add column if not exists active boolean generated always as (coalesce((data ->> 'active')::boolean, true)) stored;
create index if not exists booking_series_customer_idx on public.booking_series (customer_id);

drop trigger if exists touch_booking_series on public.booking_series;
create trigger touch_booking_series before insert or update on public.booking_series
  for each row execute function public.touch_row();

alter table public.booking_series enable row level security;

-- Customers read their own series; staff read everything. All writes go through the server (secret key).
drop policy if exists "series: own or staff" on public.booking_series;
create policy "series: own or staff" on public.booking_series
  for select to authenticated using (customer_id = auth.uid()::text or public.is_staff());
grant select on public.booking_series to authenticated;
grant all on public.booking_series to service_role;

-- Find all visits of a series quickly; never create the same visit twice
create index if not exists bookings_series_idx on public.bookings ((data -> 'series' ->> 'id'));
create unique index if not exists bookings_series_visit_uniq on public.bookings ((data -> 'series' ->> 'id'), (data -> 'series' ->> 'index'))
  where data ? 'series';
