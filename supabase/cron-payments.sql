-- =====================================================================
-- Hourly payment job (Supabase Cron). Run ONCE in Supabase → SQL Editor AFTER the website is live.
-- Every hour at :05 it calls https://<your-site>/api/cron/payments, which:
--   • charges visits starting within 24 hours,
--   • retries failed charges at 12h and 6h before,
--   • cancels a visit still unpaid 4 hours before it starts (only that visit).
-- Before running, replace the two values in step 1 (keep the quotes):
--   https://YOUR-SITE.com   → the live website address, e.g. https://ginnaraservices.co.uk
--   YOUR-CRON-SECRET        → the same value as CRON_SECRET in Vercel's environment variables
-- =====================================================================

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- 1. Keep the address and the secret in Supabase Vault (encrypted), not in the job itself
select vault.create_secret('https://YOUR-SITE.com', 'ginnara_site_url');
select vault.create_secret('YOUR-CRON-SECRET', 'ginnara_cron_secret');

-- 2. The hourly job (re-running this file replaces it)
select cron.unschedule('ginnara-payments') where exists (select 1 from cron.job where jobname = 'ginnara-payments');
select cron.schedule(
  'ginnara-payments',
  '5 * * * *',
  $$
  select net.http_get(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'ginnara_site_url') || '/api/cron/payments',
    headers := jsonb_build_object('Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'ginnara_cron_secret')),
    timeout_milliseconds := 60000
  );
  $$
);

-- Check it:   select * from cron.job;
-- Last runs:  select * from cron.job_run_details order by start_time desc limit 10;
-- Stop it:    select cron.unschedule('ginnara-payments');
