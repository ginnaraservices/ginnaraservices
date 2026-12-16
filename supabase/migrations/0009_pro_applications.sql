-- Become a Pro: applications, private documents, quiz and duplicate checks.
-- Run once in Supabase → SQL Editor. Safe to run again.
--
-- Security model:
-- * Everything is written by the website's server (service role) after it checks who is signed in.
-- * Applicants may only READ their own application and document list. They can never read quiz answers,
--   other applicants, duplicate flags, fingerprints or the review history.
-- * Staff read through the server too; the policies below also let staff read directly.
-- * Quiz questions (with the correct answers) have NO policy for browsers at all: only the server can read them.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- applications
create table if not exists public.pro_applications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users (id) on delete cascade,
  email text not null,
  status text not null default 'draft' check (status in (
    'draft', 'details_completed', 'documents_pending', 'documents_completed', 'quiz_pending',
    'quiz_passed', 'quiz_failed', 'under_review', 'more_information_required', 'approved', 'rejected', 'on_hold')),
  -- Personal details, services, areas, availability, photo (no ID number — see id_fingerprint)
  data jsonb not null default '{}'::jsonb,
  -- Keyed HMAC of the normalised ID document number. One active application per identity.
  id_fingerprint text,
  -- Same fingerprint, kept here when the application is held as a possible duplicate (not unique)
  held_fingerprint text,
  -- Keyed HMAC of normalised full name + date of birth: a warning signal only, never proof
  name_dob_key text,
  duplicate_flag boolean not null default false,
  quiz_attempts_allowed int not null default 1 check (quiz_attempts_allowed between 1 and 5),
  info_request text,
  decision_reason text,
  reviewed_by text,
  reviewed_at timestamptz,
  pro_id text,
  submitted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists pro_applications_id_fingerprint_key on public.pro_applications (id_fingerprint) where id_fingerprint is not null;
create index if not exists pro_applications_status_idx on public.pro_applications (status);
create index if not exists pro_applications_name_dob_idx on public.pro_applications (name_dob_key);
create index if not exists pro_applications_held_idx on public.pro_applications (held_fingerprint);
alter table public.pro_applications enable row level security;
drop policy if exists "own or staff: read" on public.pro_applications;
create policy "own or staff: read" on public.pro_applications for select to authenticated using (user_id = auth.uid() or public.is_staff());

-- ---------------------------------------------------------------- document types (admin decides what's required)
create table if not exists public.pro_document_types (
  id text primary key,
  name text not null,
  description text not null default '',
  required boolean not null default false,
  active boolean not null default true,
  sort int not null default 0
);
alter table public.pro_document_types enable row level security;
drop policy if exists "read: everyone" on public.pro_document_types;
create policy "read: everyone" on public.pro_document_types for select to anon, authenticated using (true);

insert into public.pro_document_types (id, name, description, required, sort) values
  ('identity', 'Identity document', 'A clear photo or scan of your passport, UK photo driving licence or national ID card, so we know who you are.', true, 1),
  ('right_to_work', 'Right to work in the UK', 'UK/Irish passport, a share code result, BRP or visa. UK law requires us to check this before you can work.', true, 2),
  ('proof_of_address', 'Proof of address', 'A utility bill, bank statement or council tax letter from the last 3 months.', false, 3),
  ('dbs', 'DBS certificate', 'If you have a DBS certificate, upload it here. It helps customers trust you.', false, 4),
  ('qualification', 'Qualifications or references', 'Cleaning certificates, training or a reference from a previous employer.', false, 5),
  ('other', 'Other supporting document', 'Anything else you would like us to see.', false, 6)
on conflict (id) do nothing;

-- ---------------------------------------------------------------- uploaded documents (files live in the private bucket)
create table if not exists public.pro_documents (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.pro_applications (id) on delete cascade,
  doc_type text not null references public.pro_document_types (id),
  file_name text not null,
  storage_path text not null,
  mime_type text not null,
  size_bytes int not null,
  sha256 text not null,
  status text not null default 'uploaded' check (status in ('uploaded', 'verified', 'rejected', 'replace_requested')),
  admin_note text,
  uploaded_at timestamptz not null default now(),
  reviewed_at timestamptz,
  unique (application_id, doc_type)
);
create index if not exists pro_documents_sha_idx on public.pro_documents (sha256);
alter table public.pro_documents enable row level security;
drop policy if exists "own or staff: read" on public.pro_documents;
create policy "own or staff: read" on public.pro_documents for select to authenticated using (
  public.is_staff() or exists (select 1 from public.pro_applications a where a.id = application_id and a.user_id = auth.uid()));

-- ---------------------------------------------------------------- quiz (answers: server only)
create table if not exists public.pro_quiz_questions (
  id uuid primary key default gen_random_uuid(),
  topic text not null default '',
  question text not null,
  options jsonb not null check (jsonb_typeof(options) = 'array' and jsonb_array_length(options) = 4),
  correct_index int not null check (correct_index between 0 and 3),
  active boolean not null default true,
  sort int not null default 0,
  created_at timestamptz not null default now()
);
alter table public.pro_quiz_questions enable row level security;
-- (no policies: browsers can never read questions or answers directly)

create table if not exists public.pro_quiz_attempts (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.pro_applications (id) on delete cascade,
  attempt_no int not null,
  question_ids jsonb not null,
  -- Per-applicant shuffled answer order for each question (server only), e.g. [[2,0,3,1], ...]
  option_orders jsonb not null default '[]'::jsonb,
  started_at timestamptz not null default now(),
  submitted_at timestamptz,
  total int,
  correct int,
  percent numeric(5, 2),
  pass_mark numeric(5, 2),
  passed boolean,
  unique (application_id, attempt_no)
);
alter table public.pro_quiz_attempts enable row level security;

create table if not exists public.pro_quiz_answers (
  attempt_id uuid not null references public.pro_quiz_attempts (id) on delete cascade,
  question_id uuid not null,
  position int not null,
  question text not null,
  options jsonb not null,
  chosen_index int not null check (chosen_index between 0 and 3),
  correct_index int not null,
  is_correct boolean not null,
  primary key (attempt_id, question_id)
);
alter table public.pro_quiz_answers enable row level security;

-- ---------------------------------------------------------------- duplicate flags and history
create table if not exists public.pro_duplicate_flags (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.pro_applications (id) on delete cascade,
  other_application_id uuid references public.pro_applications (id) on delete set null,
  kind text not null check (kind in ('id_document', 'name_dob', 'same_file', 'email')),
  detail jsonb not null default '{}'::jsonb,
  status text not null default 'open' check (status in ('open', 'not_duplicate', 'confirmed')),
  resolved_by text,
  resolved_at timestamptz,
  note text,
  created_at timestamptz not null default now()
);
create index if not exists pro_duplicate_flags_app_idx on public.pro_duplicate_flags (application_id);
alter table public.pro_duplicate_flags enable row level security;
drop policy if exists "staff: read" on public.pro_duplicate_flags;
create policy "staff: read" on public.pro_duplicate_flags for select to authenticated using (public.is_staff());

create table if not exists public.pro_application_events (
  id bigint generated always as identity primary key,
  application_id uuid not null references public.pro_applications (id) on delete cascade,
  kind text not null,
  actor_role text not null,
  actor_id text,
  actor_name text,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists pro_application_events_app_idx on public.pro_application_events (application_id, created_at);
alter table public.pro_application_events enable row level security;
drop policy if exists "staff: read" on public.pro_application_events;
create policy "staff: read" on public.pro_application_events for select to authenticated using (public.is_staff());

-- ---------------------------------------------------------------- private document bucket (never public)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('pro-documents', 'pro-documents', false, 10485760, array['application/pdf', 'image/jpeg', 'image/png'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- Files are stored as <user id>/<file>. Applicants may read only their own folder; staff may read all.
-- Uploads use one-time signed upload URLs made by the server, so no insert/update/delete policy is needed.
drop policy if exists "pro-documents: own or staff read" on storage.objects;
create policy "pro-documents: own or staff read" on storage.objects for select to authenticated using (
  bucket_id = 'pro-documents' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_staff()));

-- Pass mark (admin can change it in Admin → Cleaners → Quiz & documents)
insert into public.site_config (id, data) values ('applications', '{"passMark": 75}'::jsonb) on conflict (id) do nothing;

-- ---------------------------------------------------------------- starting quiz: 20 questions (only if none yet)
do $$
begin
  if not exists (select 1 from public.pro_quiz_questions) then
    insert into public.pro_quiz_questions (sort, topic, question, options, correct_index) values
    (1, 'Cleaning techniques', 'When cleaning a room, which order is usually best?', '["Floors first, then surfaces, then high areas", "High areas first, working down to the floor last", "Any order, as long as everything gets cleaned", "Floors first and high areas last"]', 1),
    (2, 'Cleaning techniques', 'What is the best way to use microfibre cloths to avoid spreading germs between areas?', '["Use one cloth for the whole home", "Use colour-coded cloths for different areas, e.g. toilets vs kitchen", "Rinse the same cloth in the sink between rooms", "Only use paper towels"]', 1),
    (3, 'Cleaning techniques', 'A customer''s glass shower screen has limescale. What should you do first?', '["Scrub it with a metal scourer", "Use a suitable descaler following the label, then rinse and dry", "Use bleach to dissolve it", "Leave it, limescale can''t be removed"]', 1),
    (4, 'Products & surfaces', 'Which product should NEVER be used on natural stone such as marble or granite?', '["A pH-neutral stone cleaner", "Warm water and a soft cloth", "Vinegar or other acidic cleaners", "A damp microfibre cloth"]', 2),
    (5, 'Products & surfaces', 'Before using a new product on a surface you are unsure about, you should:', '["Use it on the whole surface quickly", "Test it on a small hidden area first", "Mix it with another product to make it stronger", "Ask the customer to do it"]', 1),
    (6, 'Products & surfaces', 'How should you clean a wooden floor with a protective finish?', '["Soak it with plenty of water", "Use a steam mop on the highest setting", "Use a well-wrung mop and a cleaner suitable for wood floors", "Use bleach diluted in hot water"]', 2),
    (7, 'Chemical safety', 'Why must bleach never be mixed with ammonia or acidic cleaners?', '["It makes the cleaner less effective", "It can release toxic gases", "It changes the colour of the cleaner", "It is fine to mix them"]', 1),
    (8, 'Chemical safety', 'Where should you find safe-use instructions for a cleaning chemical?', '["On the product label and safety data sheet", "From another cleaner''s memory", "There are none for household products", "On social media"]', 0),
    (9, 'Chemical safety', 'A product label shows you should wear gloves. What do you do?', '["Wear suitable gloves every time you use it", "Only wear gloves if your hands are sore", "Ignore it for quick jobs", "Ask the customer for permission not to"]', 0),
    (10, 'Chemical safety', 'You need to move a cleaning product into a different bottle. What must you do?', '["Use any empty drinks bottle", "Use a clean, properly labelled container meant for that product", "Mix it with water so it is safer", "Never label it"]', 1),
    (11, 'Hygiene', 'What is the most important way to prevent cross-contamination between the bathroom and kitchen?', '["Use separate cloths and equipment for each area", "Clean the kitchen after the toilet with the same cloth", "Use more product", "Clean faster"]', 0),
    (12, 'Hygiene', 'When should you wash or sanitise your hands during a clean?', '["Only at the end of the day", "Before starting, after cleaning toilets/bins, and after removing gloves", "Never, gloves are enough", "Only if they look dirty"]', 1),
    (13, 'Customer service', 'You arrive and the customer asks for a task that is not in the booking. What should you do?', '["Refuse rudely", "Do it without saying anything and skip other tasks", "Politely explain what is booked and contact Ginnara if extra time or tasks are needed", "Leave the job"]', 2),
    (14, 'Customer service', 'You are running 15 minutes late for a booking. What should you do?', '["Say nothing and arrive late", "Let the customer and Ginnara know as soon as possible with your new arrival time", "Cancel the booking", "Turn up and leave early to make up time"]', 1),
    (15, 'Professional conduct', 'Which of these is professional behaviour at a customer''s home?', '["Using your phone for personal calls during the clean", "Inviting a friend along to help", "Arriving on time, being polite and focusing on the job", "Eating the customer''s food"]', 2),
    (16, 'Professional conduct', 'You cannot attend a booking tomorrow because you are unwell. What do you do?', '["Not turn up", "Tell Ginnara as early as possible so the customer can be helped", "Send a friend in your place without telling anyone", "Tell the customer after the start time"]', 1),
    (17, 'Property & privacy', 'You accidentally break a customer''s ornament. What is the right thing to do?', '["Hide it", "Tell the customer and Ginnara straight away and be honest", "Glue it and say nothing", "Blame the customer''s pet"]', 1),
    (18, 'Property & privacy', 'A customer leaves letters and a laptop open on the desk. You should:', '["Read them while you dust", "Take photos to show friends", "Respect their privacy: clean around them without reading or touching more than needed", "Move them into the bin"]', 2),
    (19, 'Complaints & situations', 'A customer complains that a room was not cleaned properly. What should you do?', '["Argue with them", "Listen calmly, apologise, and offer to put it right or pass it to Ginnara", "Ignore the complaint", "Leave immediately"]', 1),
    (20, 'Complaints & situations', 'You arrive and no one answers, and the access instructions don''t work. What do you do?', '["Leave without telling anyone", "Try to get in through a window", "Contact the customer and Ginnara, wait a reasonable time and follow their instructions", "Ask a neighbour to let you in"]', 2);
  end if;
end $$;
