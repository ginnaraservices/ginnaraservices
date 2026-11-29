-- =====================================================================
-- Emails (Resend): a log of every email so nothing is sent twice and failures are visible.
-- Run once in Supabase → SQL Editor (safe to re-run).
-- =====================================================================

create table if not exists public.email_log (
  id uuid primary key default gen_random_uuid(),
  -- One key per real-world event (e.g. "cancelled:GN-ABC123"): the same email can never go out twice
  key text not null,
  kind text not null,
  to_email text not null,
  subject text not null,
  booking_ref text,
  status text not null check (status in ('sending', 'sent', 'failed', 'skipped')),
  provider_id text,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists email_log_key_uniq on public.email_log (key);
create index if not exists email_log_created_idx on public.email_log (created_at desc);
alter table public.email_log enable row level security;

-- Only staff can look at the log; nobody writes from the browser
drop policy if exists "email log: staff" on public.email_log;
create policy "email log: staff" on public.email_log for select to authenticated using (public.is_staff());
grant select on public.email_log to authenticated;
grant all on public.email_log to service_role;
