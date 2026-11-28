-- =====================================================================
-- Admin assigns partners: partners no longer see unassigned bookings.
-- Run once in Supabase → SQL Editor (safe to re-run).
-- =====================================================================

-- Bookings: the customer, the assigned partner, or staff. (Removed: approved partners reading open requests.)
drop policy if exists "read" on public.bookings;
create policy "read" on public.bookings for select to authenticated using (
  customer_id = auth.uid()::text
  or pro_id = auth.uid()::text
  or public.is_staff()
);
