-- Become a Pro: new order (details → quiz → identity & verification → video interview → admin decision),
-- Identity & Verification (NI number, right to work, DBS, passport/ID, profile picture) and interview slots.
-- Run once in Supabase → SQL Editor. Safe to run again.
--
-- Security model (same as 0009):
-- * Only the website's server (service role) writes, after checking who is signed in.
-- * NI numbers and share codes are encrypted by the server before they reach the database; the new tables
--   have NO browser access at all (no policies, privileges revoked). Applicants only ever see statuses.
-- * Files stay in the private 'pro-documents' bucket (no public bucket, no public URLs).

-- ---------------------------------------------------------------- application statuses (new order)
alter table public.pro_applications drop constraint if exists pro_applications_status_check;
alter table public.pro_applications add constraint pro_applications_status_check check (status in (
  'draft', 'details_completed', 'quiz_pending', 'quiz_passed', 'quiz_failed',
  'documents_pending', 'documents_completed', 'interview_pending', 'interview_booked',
  'under_review', 'more_information_required', 'approved', 'rejected', 'on_hold'));

-- Where "Send back for review" returns to after the team asked for more information
alter table public.pro_applications add column if not exists info_return_status text;
alter table public.pro_applications add column if not exists interview_reschedules int not null default 0;

-- Applications started under the old order (documents first, quiz not taken yet) now take the quiz first
update public.pro_applications a set status = 'details_completed', updated_at = now()
where a.status in ('documents_pending', 'documents_completed')
  and not exists (select 1 from public.pro_quiz_attempts t where t.application_id = a.id and t.submitted_at is not null);

-- ---------------------------------------------------------------- documents: verification statuses and details
alter table public.pro_documents drop constraint if exists pro_documents_status_check;
alter table public.pro_documents add constraint pro_documents_status_check check (status in (
  'uploaded',          -- submitted, the applicant can still change it
  'pending',           -- sent for verification
  'verified', 'rejected',
  'info_required',     -- the team asked for a replacement or more information
  'replace_requested'  -- (older name for info_required)
));
-- e.g. {"idKind":"passport"} or {"issueDate":"2025-03-01","certificateNumber":"001234567890"}
alter table public.pro_documents add column if not exists meta jsonb not null default '{}'::jsonb;
alter table public.pro_documents add column if not exists reviewed_by text;

-- The verification cards (fixed). Older optional types are hidden; the team can switch them back on in setup.
insert into public.pro_document_types (id, name, description, required, active, sort) values
  ('identity', 'Passport', 'The photo page of your passport. No passport? Choose another photo ID.', true, true, 1),
  ('dbs', 'DBS certificate', 'Optional. If you have a DBS certificate (Basic, Standard or Enhanced), upload it here.', false, true, 2),
  ('profile_photo', 'Profile picture', 'A clear, friendly photo of your face. Customers see it once you are approved.', true, true, 3)
on conflict (id) do update set name = excluded.name, description = excluded.description, required = excluded.required, active = true, sort = excluded.sort;
update public.pro_document_types set active = false where id in ('right_to_work', 'proof_of_address', 'qualification', 'other');

-- ---------------------------------------------------------------- NI number and right to work (encrypted, server only)
create table if not exists public.pro_verifications (
  application_id uuid primary key references public.pro_applications (id) on delete cascade,
  -- National Insurance number: AES-256-GCM ciphertext + a masked copy for display (e.g. "AB •• •• 56 C")
  ni_cipher text,
  ni_masked text,
  ni_status text not null default 'not_submitted',
  ni_submitted_at timestamptz,
  ni_reviewed_at timestamptz,
  ni_reviewed_by text,
  ni_note text,
  -- Right to work: a share code, or British/Irish citizen (checked against the passport)
  rtw_route text check (rtw_route in ('share_code', 'british_irish')),
  share_code_cipher text,
  share_code_masked text,
  share_code_deleted_at timestamptz,
  rtw_status text not null default 'not_submitted',
  rtw_submitted_at timestamptz,
  rtw_checked_on date,
  rtw_reviewed_at timestamptz,
  rtw_reviewed_by text,
  rtw_restrictions text,
  rtw_expiry date,
  rtw_note text,
  updated_at timestamptz not null default now(),
  constraint pro_verifications_ni_status_check check (ni_status in ('not_submitted', 'submitted', 'pending', 'verified', 'rejected', 'info_required')),
  constraint pro_verifications_rtw_status_check check (rtw_status in ('not_submitted', 'submitted', 'pending', 'verified', 'rejected', 'info_required'))
);
alter table public.pro_verifications enable row level security;
-- (no policies: only the server can read or write)

-- ---------------------------------------------------------------- video interview slots
create table if not exists public.pro_interview_slots (
  id uuid primary key default gen_random_uuid(),
  starts_at timestamptz not null,
  minutes int not null default 30 check (minutes between 10 and 180),
  -- One application per slot, and one slot per application
  application_id uuid unique references public.pro_applications (id) on delete set null,
  booked_at timestamptz,
  created_by text,
  created_at timestamptz not null default now()
);
create index if not exists pro_interview_slots_start_idx on public.pro_interview_slots (starts_at);
alter table public.pro_interview_slots enable row level security;
-- (no policies: only the server can read or write)

-- ---------------------------------------------------------------- access (lesson from 0010: grant explicitly)
grant all on public.pro_verifications, public.pro_interview_slots to service_role;
revoke all on public.pro_verifications, public.pro_interview_slots from anon, authenticated;

-- Meeting link for interviews (the team sets it in admin → Quiz & documents)
insert into public.site_config (id, data) values ('applications', '{"passMark":75}'::jsonb) on conflict (id) do nothing;
