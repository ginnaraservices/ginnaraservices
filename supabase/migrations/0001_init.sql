-- =====================================================================
-- Ginnara Cleaning — database schema, security rules and roles
-- Run once in Supabase → SQL Editor (safe to re-run: uses IF NOT EXISTS / OR REPLACE).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Roles
-- ---------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  role text not null default 'customer' check (role in ('customer', 'pro', 'owner', 'manager', 'staff')),
  created_at timestamptz not null default now()
);
alter table public.profiles enable row level security;

create or replace function public.my_role() returns text
language sql stable security definer set search_path = public as $$
  select role from public.profiles where id = auth.uid()
$$;

create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role() in ('owner', 'manager', 'staff'), false)
$$;

create or replace function public.is_manager() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role() in ('owner', 'manager'), false)
$$;

create or replace function public.is_owner() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role() = 'owner', false)
$$;

create or replace function public.is_service_role() returns boolean
language sql stable as $$
  select coalesce(auth.jwt() ->> 'role', '') = 'service_role'
$$;

-- New sign-ups get a profile. Only "customer" or "pro" can be self-chosen;
-- admin roles are granted by the owner from the admin panel (server side).
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, role)
  values (
    new.id,
    case when new.raw_user_meta_data ->> 'account_type' = 'pro' then 'pro' else 'customer' end
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

drop policy if exists "profiles: own or staff" on public.profiles;
create policy "profiles: own or staff" on public.profiles
  for select to authenticated using (id = auth.uid() or public.is_staff());

-- ---------------------------------------------------------------------
-- 2. Collections — every row stores the app object as JSON in `data`.
--    A few columns are generated from it so security rules can use them.
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'services', 'categories', 'extras', 'locations', 'packages', 'faqs', 'posts', 'templates',
    'reviews', 'coupons', 'contacts', 'notifications', 'activity', 'admins',
    'customers', 'pros', 'bookings', 'site_config'
  ] loop
    execute format(
      'create table if not exists public.%I (
         id text primary key,
         data jsonb not null,
         sort integer not null default 0,
         created_at timestamptz not null default now(),
         updated_at timestamptz not null default now()
       )', t);
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- Generated columns used by the security rules
alter table public.bookings add column if not exists customer_id text generated always as (data ->> 'customerId') stored;
alter table public.bookings add column if not exists pro_id text generated always as (data ->> 'proId') stored;
alter table public.bookings add column if not exists status text generated always as (data ->> 'status') stored;
alter table public.pros add column if not exists status text generated always as (data ->> 'status') stored;
alter table public.reviews add column if not exists published boolean generated always as (coalesce((data ->> 'published')::boolean, false)) stored;
alter table public.reviews add column if not exists customer_id text generated always as (data ->> 'customerId') stored;
alter table public.posts add column if not exists published boolean generated always as (coalesce((data ->> 'published')::boolean, true)) stored;

create index if not exists bookings_customer_idx on public.bookings (customer_id);
create index if not exists bookings_pro_idx on public.bookings (pro_id);
create index if not exists bookings_status_idx on public.bookings (status);

create or replace function public.is_approved_pro() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.pros where id = auth.uid()::text and status = 'approved')
$$;

-- Keep updated_at fresh and never store passwords (Supabase Auth owns them)
create or replace function public.touch_row() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  new.data := new.data - 'password';
  return new;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array[
    'services', 'categories', 'extras', 'locations', 'packages', 'faqs', 'posts', 'templates',
    'reviews', 'coupons', 'contacts', 'notifications', 'activity', 'admins',
    'customers', 'pros', 'bookings', 'site_config'
  ] loop
    execute format('drop trigger if exists touch_%1$s on public.%1$I', t);
    execute format('create trigger touch_%1$s before insert or update on public.%1$I for each row execute function public.touch_row()', t);
  end loop;
end $$;

-- Customers can edit their own profile, but not their status or the admin's private notes
create or replace function public.protect_customer() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if public.is_service_role() or public.is_staff() then return new; end if;
  if tg_op = 'UPDATE' then
    new.id := old.id;
    new.data := jsonb_set(new.data, '{status}', coalesce(old.data -> 'status', '"active"'));
    new.data := case when old.data ? 'notes' then jsonb_set(new.data, '{notes}', old.data -> 'notes') else new.data - 'notes' end;
  end if;
  return new;
end;
$$;
drop trigger if exists protect_customer on public.customers;
create trigger protect_customer before insert or update on public.customers
  for each row execute function public.protect_customer();

-- Cleaners can edit their own profile/availability, but not approval, rating, jobs or payouts
create or replace function public.protect_pro() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if public.is_service_role() or public.is_staff() then return new; end if;
  if tg_op = 'INSERT' then
    new.data := new.data || jsonb_build_object('status', 'pending', 'rating', 0, 'jobs', 0);
  else
    new.id := old.id;
    new.data := new.data || jsonb_build_object(
      'status', old.data -> 'status',
      'rating', old.data -> 'rating',
      'jobs', old.data -> 'jobs'
    );
    new.data := case when old.data ? 'lastPayoutAt' then jsonb_set(new.data, '{lastPayoutAt}', old.data -> 'lastPayoutAt') else new.data - 'lastPayoutAt' end;
  end if;
  return new;
end;
$$;
drop trigger if exists protect_pro on public.pros;
create trigger protect_pro before insert or update on public.pros
  for each row execute function public.protect_pro();

-- Approved cleaners shown publicly (name, photo, rating — never email or phone)
create or replace view public.pros_public as
  select id,
         jsonb_build_object(
           'id', id,
           'name', data -> 'name',
           'avatar', data -> 'avatar',
           'bio', data -> 'bio',
           'rating', data -> 'rating',
           'jobs', data -> 'jobs',
           'services', data -> 'services',
           'availability', data -> 'availability',
           'status', data -> 'status',
           'createdAt', data -> 'createdAt'
         ) as data
  from public.pros
  where status = 'approved';

-- ---------------------------------------------------------------------
-- 3. Security rules (Row Level Security)
-- ---------------------------------------------------------------------
-- Public catalogue: anyone can read, managers can change
do $$
declare t text;
begin
  foreach t in array array['services', 'categories', 'extras', 'locations', 'packages', 'faqs', 'site_config'] loop
    execute format('drop policy if exists "read: everyone" on public.%I', t);
    execute format('create policy "read: everyone" on public.%I for select to anon, authenticated using (true)', t);
    execute format('drop policy if exists "write: managers" on public.%I', t);
    execute format('create policy "write: managers" on public.%I for all to authenticated using (public.is_manager()) with check (public.is_manager())', t);
  end loop;
end $$;

-- Blog posts: published posts are public
drop policy if exists "read: published or staff" on public.posts;
create policy "read: published or staff" on public.posts for select to anon, authenticated using (published or public.is_staff());
drop policy if exists "write: managers" on public.posts;
create policy "write: managers" on public.posts for all to authenticated using (public.is_manager()) with check (public.is_manager());

-- Message templates: staff only
drop policy if exists "staff" on public.templates;
create policy "staff" on public.templates for all to authenticated using (public.is_staff()) with check (public.is_staff());

-- Reviews: published are public; customers add their own; staff moderate
drop policy if exists "read" on public.reviews;
create policy "read" on public.reviews for select to anon, authenticated using (published or public.is_staff() or customer_id = auth.uid()::text);
drop policy if exists "insert: own" on public.reviews;
create policy "insert: own" on public.reviews for insert to authenticated with check (customer_id = auth.uid()::text or public.is_staff());
drop policy if exists "moderate: staff" on public.reviews;
create policy "moderate: staff" on public.reviews for update to authenticated using (public.is_staff()) with check (public.is_staff());
drop policy if exists "delete: staff" on public.reviews;
create policy "delete: staff" on public.reviews for delete to authenticated using (public.is_staff());

-- Coupons: managers only (customers check a code through the server)
drop policy if exists "managers" on public.coupons;
create policy "managers" on public.coupons for all to authenticated using (public.is_manager()) with check (public.is_manager());

-- Contact form / quote / newsletter: anyone can send, staff can read
drop policy if exists "send: everyone" on public.contacts;
create policy "send: everyone" on public.contacts for insert to anon, authenticated with check (true);
drop policy if exists "manage: staff" on public.contacts;
create policy "manage: staff" on public.contacts for select to authenticated using (public.is_staff());
drop policy if exists "update: staff" on public.contacts;
create policy "update: staff" on public.contacts for update to authenticated using (public.is_staff()) with check (public.is_staff());
drop policy if exists "delete: staff" on public.contacts;
create policy "delete: staff" on public.contacts for delete to authenticated using (public.is_staff());

-- Admin notifications: website events can create them, staff read them
drop policy if exists "create: everyone" on public.notifications;
create policy "create: everyone" on public.notifications for insert to anon, authenticated with check (true);
drop policy if exists "read: staff" on public.notifications;
create policy "read: staff" on public.notifications for select to authenticated using (public.is_staff());
drop policy if exists "update: staff" on public.notifications;
create policy "update: staff" on public.notifications for update to authenticated using (public.is_staff()) with check (public.is_staff());
drop policy if exists "delete: staff" on public.notifications;
create policy "delete: staff" on public.notifications for delete to authenticated using (public.is_staff());

-- Activity log: staff write and read; only the owner can clear it
drop policy if exists "read: staff" on public.activity;
create policy "read: staff" on public.activity for select to authenticated using (public.is_staff());
drop policy if exists "write: staff" on public.activity;
create policy "write: staff" on public.activity for insert to authenticated with check (public.is_staff());
drop policy if exists "delete: owner" on public.activity;
create policy "delete: owner" on public.activity for delete to authenticated using (public.is_owner());

-- Admin users: staff can see the team; changes go through the server (owner only)
drop policy if exists "read: staff" on public.admins;
create policy "read: staff" on public.admins for select to authenticated using (public.is_staff());

-- Customers: own record, or staff
drop policy if exists "read: own or staff" on public.customers;
create policy "read: own or staff" on public.customers for select to authenticated using (id = auth.uid()::text or public.is_staff());
drop policy if exists "update: own or staff" on public.customers;
create policy "update: own or staff" on public.customers for update to authenticated using (id = auth.uid()::text or public.is_staff()) with check (id = auth.uid()::text or public.is_staff());
drop policy if exists "insert: staff" on public.customers;
create policy "insert: staff" on public.customers for insert to authenticated with check (public.is_staff());
drop policy if exists "delete: staff" on public.customers;
create policy "delete: staff" on public.customers for delete to authenticated using (public.is_staff());

-- Cleaners: own record, or staff
drop policy if exists "read: own or staff" on public.pros;
create policy "read: own or staff" on public.pros for select to authenticated using (id = auth.uid()::text or public.is_staff());
drop policy if exists "update: own or staff" on public.pros;
create policy "update: own or staff" on public.pros for update to authenticated using (id = auth.uid()::text or public.is_staff()) with check (id = auth.uid()::text or public.is_staff());
drop policy if exists "insert: own or staff" on public.pros;
create policy "insert: own or staff" on public.pros for insert to authenticated with check (id = auth.uid()::text or public.is_staff());
drop policy if exists "delete: staff" on public.pros;
create policy "delete: staff" on public.pros for delete to authenticated using (public.is_staff());

-- Bookings: the customer, the assigned cleaner, approved cleaners for open requests, or staff.
-- Customers and cleaners change bookings only through server actions (price & refund rules).
drop policy if exists "read" on public.bookings;
create policy "read" on public.bookings for select to authenticated using (
  customer_id = auth.uid()::text
  or pro_id = auth.uid()::text
  or public.is_staff()
  or (status = 'pending' and pro_id is null and public.is_approved_pro())
);
drop policy if exists "write: staff" on public.bookings;
create policy "write: staff" on public.bookings for update to authenticated using (public.is_staff()) with check (public.is_staff());
drop policy if exists "delete: staff" on public.bookings;
create policy "delete: staff" on public.bookings for delete to authenticated using (public.is_staff());

-- ---------------------------------------------------------------------
-- 4. API access + live updates
-- ---------------------------------------------------------------------
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on all tables in schema public to anon, authenticated;
grant all on all tables in schema public to service_role;
grant select on public.pros_public to anon, authenticated;
grant execute on all functions in schema public to anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array[
    'services', 'categories', 'extras', 'locations', 'packages', 'faqs', 'posts', 'templates',
    'reviews', 'coupons', 'contacts', 'notifications', 'activity', 'admins',
    'customers', 'pros', 'bookings', 'site_config'
  ] loop
    if not exists (
      select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
