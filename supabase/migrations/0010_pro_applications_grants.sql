-- Become a Pro: table access (0009 created the tables; this lets the server use them).
-- Row-level security still decides WHICH rows a signed-in user can see.
grant all on public.pro_applications, public.pro_document_types, public.pro_documents,
  public.pro_quiz_questions, public.pro_quiz_attempts, public.pro_quiz_answers,
  public.pro_duplicate_flags, public.pro_application_events to service_role;

-- Signed-in users: read only, and RLS limits them to their own application (staff see all).
grant select on public.pro_applications, public.pro_documents, public.pro_document_types,
  public.pro_duplicate_flags, public.pro_application_events to authenticated;
grant select on public.pro_document_types to anon;

-- Quiz questions and answers are deliberately NOT granted to anon/authenticated:
-- only the server can read correct answers.
revoke all on public.pro_quiz_questions, public.pro_quiz_answers, public.pro_quiz_attempts from anon, authenticated;
