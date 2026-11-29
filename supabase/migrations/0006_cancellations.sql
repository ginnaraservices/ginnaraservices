-- =====================================================================
-- Cancellations, refunds & partner notices.
-- - refunds: one auditable refund record per cancelled booking (never deleted or overwritten)
-- - cancel_booking(): cancels one booking in ONE locked step (no double cancel / double refund)
-- - update_refund(): admin settles a refund (completed / failed / retry) atomically
-- - partner_notices: in-app messages for cleaning partners (e.g. "job cancelled")
-- Run once in Supabase → SQL Editor (safe to re-run).
-- =====================================================================

-- 1. History: allow the new event kinds and keep structured details
alter table public.booking_events add column if not exists details jsonb;
alter table public.booking_events drop constraint if exists booking_events_kind_check;
alter table public.booking_events add constraint booking_events_kind_check
  check (kind in ('rescheduled', 'assigned', 'reassigned', 'unassigned', 'cancelled', 'charged', 'refund_updated'));

-- 2. Refund records
create table if not exists public.refunds (
  id uuid primary key default gen_random_uuid(),
  booking_ref text not null references public.bookings (id) on delete cascade,
  customer_id text,
  series_id text,
  original_pence integer not null check (original_pence >= 0),
  refund_pct integer not null check (refund_pct in (0, 50, 100)),
  amount_pence integer not null check (amount_pence >= 0 and amount_pence <= original_pence),
  fee_pence integer not null check (fee_pence >= 0),
  currency text not null default 'gbp',
  status text not null check (status in ('pending', 'processing', 'completed', 'failed')),
  provider text not null default 'manual',
  provider_refund_id text,
  failure_reason text,
  policy text,
  hours_before numeric,
  reason text,
  cancelled_by text,
  attempts integer not null default 1,
  initiated_at timestamptz not null default now(),
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- One refund per booking: a retried or duplicated cancellation can never create a second refund
create unique index if not exists refunds_one_per_booking on public.refunds (booking_ref);
create index if not exists refunds_status_idx on public.refunds (status);
alter table public.refunds enable row level security;
drop policy if exists "refunds: own or staff" on public.refunds;
create policy "refunds: own or staff" on public.refunds
  for select to authenticated using (customer_id = auth.uid()::text or public.is_staff());
grant select on public.refunds to authenticated;
grant all on public.refunds to service_role;

-- 3. Partner notices (read-only for the partner; written by the server)
create table if not exists public.partner_notices (
  id text primary key,
  pro_id text not null,
  data jsonb not null,
  read boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists partner_notices_pro_idx on public.partner_notices (pro_id, created_at desc);
alter table public.partner_notices enable row level security;
drop policy if exists "notices: own or staff" on public.partner_notices;
create policy "notices: own or staff" on public.partner_notices
  for select to authenticated using (pro_id = auth.uid()::text or public.is_staff());
grant select on public.partner_notices to authenticated;
grant all on public.partner_notices to service_role;

-- 4. Cancel one booking atomically.
--    Locks the booking, rejects it if it's no longer cancellable or was changed since it was read,
--    then saves the cancelled booking, the history entry and (if money is owed back) the refund record.
create or replace function public.cancel_booking(p_ref text, p_expected_updated timestamptz, p_data jsonb, p_event jsonb, p_refund jsonb)
returns timestamptz
language plpgsql security definer set search_path = public as $$
declare
  cur_status text;
  cur_updated timestamptz;
  result timestamptz;
begin
  select status, updated_at into cur_status, cur_updated from public.bookings where id = p_ref for update;
  if not found then
    raise exception 'booking_not_found';
  end if;
  if cur_status not in ('pending', 'confirmed') then
    raise exception 'not_cancellable:%', cur_status;
  end if;
  if p_expected_updated is not null and cur_updated <> p_expected_updated then
    raise exception 'booking_changed';
  end if;

  update public.bookings set data = p_data where id = p_ref returning updated_at into result;

  insert into public.booking_events (booking_ref, customer_id, kind, prev_date, prev_time, new_date, new_time,
                                     prev_pro_id, new_pro_id, partner_outcome, reason, actor_id, actor_role, actor_name, details)
  values (p_ref, p_data ->> 'customerId', 'cancelled', p_data ->> 'date', p_data ->> 'time', p_data ->> 'date', p_data ->> 'time',
          p_event ->> 'prev_pro_id', null, p_event ->> 'partner_outcome', p_event ->> 'reason',
          p_event ->> 'actor_id', p_event ->> 'actor_role', p_event ->> 'actor_name', p_event -> 'details');

  if p_refund is not null then
    insert into public.refunds (booking_ref, customer_id, series_id, original_pence, refund_pct, amount_pence, fee_pence,
                                status, provider, policy, hours_before, reason, cancelled_by)
    values (p_ref, p_data ->> 'customerId', p_data -> 'series' ->> 'id', (p_refund ->> 'original_pence')::int,
            (p_refund ->> 'refund_pct')::int, (p_refund ->> 'amount_pence')::int, (p_refund ->> 'fee_pence')::int,
            'pending', coalesce(p_refund ->> 'provider', 'manual'), p_refund ->> 'policy',
            (p_refund ->> 'hours_before')::numeric, p_refund ->> 'reason', p_refund ->> 'cancelled_by');
  end if;
  return result;
end;
$$;

-- 5. Settle a refund (admin): pending → completed / failed, failed → pending (retry). Completed is final.
--    Updates the refund record, the booking's refund/payment status and the history in one step.
create or replace function public.update_refund(p_id uuid, p_status text, p_reference text, p_failure text, p_actor jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  r public.refunds%rowtype;
  b jsonb;
  pay text;
begin
  select * into r from public.refunds where id = p_id for update;
  if not found then raise exception 'refund_not_found'; end if;
  if r.status = 'completed' then raise exception 'refund_already_completed'; end if;
  if p_status = 'completed' and r.status not in ('pending', 'processing', 'failed') then raise exception 'bad_transition'; end if;
  if p_status = 'failed' and r.status not in ('pending', 'processing') then raise exception 'bad_transition'; end if;
  if p_status = 'pending' and r.status <> 'failed' then raise exception 'bad_transition'; end if;
  if p_status not in ('completed', 'failed', 'pending') then raise exception 'bad_status'; end if;

  update public.refunds set
    status = p_status,
    provider_refund_id = coalesce(nullif(p_reference, ''), provider_refund_id),
    failure_reason = case when p_status = 'failed' then p_failure when p_status = 'completed' then null else failure_reason end,
    attempts = case when p_status = 'pending' then attempts + 1 else attempts end,
    completed_at = case when p_status = 'completed' then now() else null end,
    updated_at = now()
  where id = p_id returning * into r;

  select data into b from public.bookings where id = r.booking_ref for update;
  pay := case when p_status = 'completed' then (case when r.amount_pence >= r.original_pence then 'refunded' else 'partially_refunded' end) else 'paid' end;
  b := jsonb_set(b, '{paymentStatus}', to_jsonb(pay));
  b := jsonb_set(b, '{refund}', coalesce(b -> 'refund', '{}'::jsonb)
        || jsonb_build_object('status', r.status, 'providerRef', r.provider_refund_id, 'failureReason', r.failure_reason,
                              'completedAt', r.completed_at, 'attempts', r.attempts));
  if p_status = 'completed' then b := jsonb_set(b, '{refundedAt}', to_jsonb(now())); end if;
  update public.bookings set data = b where id = r.booking_ref;

  insert into public.booking_events (booking_ref, customer_id, kind, actor_id, actor_role, actor_name, reason, details)
  values (r.booking_ref, r.customer_id, 'refund_updated', p_actor ->> 'id', p_actor ->> 'role', p_actor ->> 'name',
          coalesce(p_failure, p_reference),
          jsonb_build_object('status', r.status, 'amount_pence', r.amount_pence, 'reference', r.provider_refund_id));
  return to_jsonb(r);
end;
$$;

revoke execute on function public.cancel_booking(text, timestamptz, jsonb, jsonb, jsonb) from public, anon, authenticated;
revoke execute on function public.update_refund(uuid, text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.cancel_booking(text, timestamptz, jsonb, jsonb, jsonb) to service_role;
grant execute on function public.update_refund(uuid, text, text, text, jsonb) to service_role;

-- 6. apply_booking_change(): same as 0004, but the history entry also keeps structured details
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
                                       prev_pro_id, new_pro_id, partner_outcome, reason, actor_id, actor_role, actor_name, details)
    values (p_ref, p_data ->> 'customerId', p_event ->> 'kind', p_event ->> 'prev_date', p_event ->> 'prev_time',
            p_event ->> 'new_date', p_event ->> 'new_time', p_event ->> 'prev_pro_id', p_event ->> 'new_pro_id',
            p_event ->> 'partner_outcome', p_event ->> 'reason', p_event ->> 'actor_id', p_event ->> 'actor_role', p_event ->> 'actor_name',
            p_event -> 'details');
  end if;
  return result;
end;
$$;
revoke execute on function public.apply_booking_change(text, timestamptz, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.apply_booking_change(text, timestamptz, jsonb, jsonb) to service_role;
