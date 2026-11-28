-- =====================================================================
-- Spam protection: rate limits, server-only public forms, fixed customer email.
-- Run once in Supabase → SQL Editor (safe to re-run).
-- =====================================================================

-- 1. Rate-limit counters (used only by the server with the secret key)
create table if not exists public.rate_limits (
  key text primary key,
  hits integer not null default 0,
  window_start timestamptz not null default now()
);
alter table public.rate_limits enable row level security; -- no policies: browsers can't read or write it

-- Counts one attempt for `p_key`. Returns true if still within `p_max` attempts per `p_window_seconds`.
create or replace function public.rate_limit_hit(p_key text, p_max integer, p_window_seconds integer)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  current_hits integer;
begin
  insert into public.rate_limits as r (key, hits, window_start)
  values (p_key, 1, now())
  on conflict (key) do update set
    hits = case when r.window_start < now() - make_interval(secs => p_window_seconds) then 1 else r.hits + 1 end,
    window_start = case when r.window_start < now() - make_interval(secs => p_window_seconds) then now() else r.window_start end
  returning hits into current_hits;

  -- tidy up old counters now and then
  if random() < 0.02 then
    delete from public.rate_limits where window_start < now() - interval '2 days';
  end if;

  return current_hits <= p_max;
end;
$$;

-- Only the server may call it
revoke execute on function public.rate_limit_hit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.rate_limit_hit(text, integer, integer) to service_role;

-- 2. Contact/quote/newsletter, admin notifications and reviews are now created only by the server
drop policy if exists "send: everyone" on public.contacts;
drop policy if exists "create: everyone" on public.notifications;
drop policy if exists "insert: own" on public.reviews;

-- 3. Customers can't change their own email (it's their login)
create or replace function public.protect_customer() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if public.is_service_role() or public.is_staff() then return new; end if;
  if tg_op = 'UPDATE' then
    new.id := old.id;
    new.data := jsonb_set(new.data, '{status}', coalesce(old.data -> 'status', '"active"'));
    new.data := jsonb_set(new.data, '{email}', coalesce(old.data -> 'email', 'null'::jsonb));
    new.data := case when old.data ? 'notes' then jsonb_set(new.data, '{notes}', old.data -> 'notes') else new.data - 'notes' end;
  end if;
  return new;
end;
$$;
