-- =====================================================================
-- Rescheduling & partner reassignment: change history + one locked, atomic update.
-- Run once in Supabase → SQL Editor (safe to re-run).
-- =====================================================================

-- 1. Booking change history (every reschedule / partner assignment, never overwritten)
create table if not exists public.booking_events (
  id uuid primary key default gen_random_uuid(),
  booking_ref text not null references public.bookings (id) on delete cascade,
  customer_id text,
  kind text not null check (kind in ('rescheduled', 'assigned', 'reassigned', 'unassigned')),
  prev_date text,
  prev_time text,
  new_date text,
  new_time text,
  prev_pro_id text,
  new_pro_id text,
  partner_outcome text check (partner_outcome in ('retained', 'removed', 'replaced', 'assigned', 'none')),
  reason text,
  actor_id text,
  actor_role text,
  actor_name text,
  created_at timestamptz not null default now()
);
create index if not exists booking_events_ref_idx on public.booking_events (booking_ref, created_at);
create index if not exists booking_events_customer_idx on public.booking_events (customer_id);
alter table public.booking_events enable row level security;

-- Customers read the history of their own bookings; staff read everything. Nobody writes from the browser.
drop policy if exists "read: own or staff" on public.booking_events;
create policy "read: own or staff" on public.booking_events
  for select to authenticated using (customer_id = auth.uid()::text or public.is_staff());
grant select on public.booking_events to authenticated;
grant all on public.booking_events to service_role;

-- 2. Does this partner already have a job overlapping [start, start+minutes) on that date (plus travel buffer)?
create or replace function public.pro_has_overlap(p_pro text, p_ref text, p_date text, p_start integer, p_minutes integer, p_buffer integer)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from public.bookings b
    where b.pro_id = p_pro
      and b.id <> p_ref
      and b.status in ('pending', 'confirmed')
      and b.data ->> 'date' = p_date
      and p_start < (split_part(b.data ->> 'time', ':', 1)::int * 60 + split_part(b.data ->> 'time', ':', 2)::int
                     + round(coalesce((b.data -> 'options' ->> 'hours')::numeric, 0) * 60)::int + p_buffer)
      and (split_part(b.data ->> 'time', ':', 1)::int * 60 + split_part(b.data ->> 'time', ':', 2)::int)
          < p_start + p_minutes + p_buffer
  )
$$;

-- 3. Apply a booking change atomically:
--    locks the booking (and the partner, if any), rejects stale edits, re-checks the partner for
--    overlapping jobs under the lock (no double-booking, even with two admins at once),
--    saves the booking and records the history entry — all or nothing.
create or replace function public.apply_booking_change(p_ref text, p_expected_updated timestamptz, p_data jsonb, p_event jsonb)
returns timestamptz
language plpgsql security definer set search_path = public as $$
declare
  current_updated timestamptz;
  pro text := nullif(p_data ->> 'proId', '');
  start_min integer;
  minutes integer;
  result timestamptz;
begin
  select updated_at into current_updated from public.bookings where id = p_ref for update;
  if not found then
    raise exception 'booking_not_found';
  end if;
  if p_expected_updated is not null and current_updated <> p_expected_updated then
    raise exception 'booking_changed';
  end if;

  if pro is not null then
    perform pg_advisory_xact_lock(hashtext('pro:' || pro));
    start_min := split_part(p_data ->> 'time', ':', 1)::int * 60 + split_part(p_data ->> 'time', ':', 2)::int;
    minutes := round(coalesce((p_data -> 'options' ->> 'hours')::numeric, 0) * 60)::int;
    if public.pro_has_overlap(pro, p_ref, p_data ->> 'date', start_min, minutes, 30) then
      raise exception 'partner_busy';
    end if;
  end if;

  update public.bookings set data = p_data where id = p_ref returning updated_at into result;

  if p_event is not null then
    insert into public.booking_events (booking_ref, customer_id, kind, prev_date, prev_time, new_date, new_time,
                                       prev_pro_id, new_pro_id, partner_outcome, reason, actor_id, actor_role, actor_name)
    values (p_ref, p_data ->> 'customerId', p_event ->> 'kind', p_event ->> 'prev_date', p_event ->> 'prev_time',
            p_event ->> 'new_date', p_event ->> 'new_time', p_event ->> 'prev_pro_id', p_event ->> 'new_pro_id',
            p_event ->> 'partner_outcome', p_event ->> 'reason', p_event ->> 'actor_id', p_event ->> 'actor_role', p_event ->> 'actor_name');
  end if;
  return result;
end;
$$;

-- Only the server (secret key) may call these
revoke execute on function public.pro_has_overlap(text, text, text, integer, integer, integer) from public, anon, authenticated;
revoke execute on function public.apply_booking_change(text, timestamptz, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.pro_has_overlap(text, text, text, integer, integer, integer) to service_role;
grant execute on function public.apply_booking_change(text, timestamptz, jsonb, jsonb) to service_role;

-- Live updates for the history panel
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'booking_events') then
    alter publication supabase_realtime add table public.booking_events;
  end if;
end $$;
