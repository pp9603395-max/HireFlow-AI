-- HireFlow AI — Enterprise Upgrade Migration (0003)
-- Additive, idempotent migration. Safe to run after 0001_initial_schema.sql and 0002_persistent_ai_artifacts.sql.
-- Run in Supabase SQL Editor.

-- 1. Extend profiles with workspace & notification preferences
alter table public.profiles
  add column if not exists job_title text,
  add column if not exists role text not null default 'recruiter',
  add column if not exists notification_preferences jsonb not null default '{
    "upload_complete": true,
    "analysis_complete": true,
    "processing_failures": true,
    "interview_reminders": true,
    "pending_actions": true
  }'::jsonb,
  add column if not exists workspace_preferences jsonb not null default '{
    "retention_days": 365,
    "compact_tables": false,
    "default_pipeline_view": "board"
  }'::jsonb;

-- 2. Extend jobs with hiring instructions and tags
alter table public.jobs
  add column if not exists hiring_instructions text,
  add column if not exists tags text[] not null default '{}'::text[];

-- 3. Extend candidates with parsing diagnostics and rejection tracking
alter table public.candidates
  add column if not exists parsing_warnings text[] not null default '{}'::text[],
  add column if not exists parsing_confidence text not null default 'high',
  add column if not exists rejection_reason text;

-- Migrate legacy stage labels cleanly before updating CHECK constraints
update public.candidates set current_stage = 'Interview Scheduled' where current_stage = 'Interview';
update public.candidates set current_stage = 'Rejected' where current_stage = 'Declined';

alter table public.candidates drop constraint if exists candidates_current_stage_check;
alter table public.candidates
  add constraint candidates_current_stage_check
  check (current_stage in (
    'Uploaded',
    'Analyzed',
    'Shortlisted',
    'Interview Scheduled',
    'Interview Completed',
    'Selected',
    'Rejected'
  ));

-- Migrate candidate_status_history stage labels & constraint
update public.candidate_status_history set previous_status = 'Interview Scheduled' where previous_status = 'Interview';
update public.candidate_status_history set previous_status = 'Rejected' where previous_status = 'Declined';
update public.candidate_status_history set new_status = 'Interview Scheduled' where new_status = 'Interview';
update public.candidate_status_history set new_status = 'Rejected' where new_status = 'Declined';

alter table public.candidate_status_history drop constraint if exists candidate_status_history_new_status_check;
alter table public.candidate_status_history
  add constraint candidate_status_history_new_status_check
  check (new_status in (
    'Uploaded',
    'Analyzed',
    'Shortlisted',
    'Interview Scheduled',
    'Interview Completed',
    'Selected',
    'Rejected'
  ));

-- 4. Add certification_score to candidate_analyses (6-criterion scoring)
alter table public.candidate_analyses
  add column if not exists certification_score numeric not null default 0;

-- 5. Expand job_postings for versioning, drafts, and per-platform status tracking
alter table public.job_postings
  add column if not exists version_number integer not null default 1,
  add column if not exists is_draft boolean not null default false,
  add column if not exists platform_tracking jsonb not null default '{}'::jsonb;

-- 6. Expand email_drafts to support all 8 communication types + tone
alter table public.email_drafts
  add column if not exists tone text not null default 'professional';

alter table public.email_drafts drop constraint if exists email_drafts_draft_type_check;
alter table public.email_drafts
  add constraint email_drafts_draft_type_check
  check (draft_type in (
    'outreach',
    'shortlist_confirmation',
    'interview_invitation',
    'interview_reminder',
    'follow_up',
    'selection',
    'offer',
    'rejection'
  ));

-- 7. Expand interview_question_sets with title/stage/focus metadata
alter table public.interview_question_sets
  add column if not exists set_title text,
  add column if not exists stage_focus text;

-- 8. Interviews table
create table if not exists public.interviews (
  id uuid primary key default gen_random_uuid(),
  recruiter_id uuid not null references public.profiles(id) on delete cascade,
  job_id uuid not null references public.jobs(id) on delete cascade,
  candidate_id uuid not null references public.candidates(id) on delete cascade,
  scheduled_at timestamptz not null,
  duration_minutes integer not null default 45,
  interview_type text not null default 'Video',
  stage text not null default 'Technical Screening',
  interviewer_name text,
  meeting_location text,
  status text not null default 'scheduled'
    check (status in ('scheduled', 'completed', 'cancelled', 'no_show')),
  notes text,
  feedback text,
  evaluation_rating integer check (evaluation_rating is null or (evaluation_rating >= 1 and evaluation_rating <= 5)),
  evaluation_criteria jsonb not null default '[]'::jsonb,
  recommendation text check (recommendation is null or recommendation in ('Strong Hire', 'Hire', 'Hold', 'No Hire')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_interviews_recruiter on public.interviews(recruiter_id, scheduled_at desc);
create index if not exists idx_interviews_candidate on public.interviews(candidate_id);
create index if not exists idx_interviews_job on public.interviews(job_id);

drop trigger if exists trg_interviews_updated_at on public.interviews;
create trigger trg_interviews_updated_at
  before update on public.interviews
  for each row execute function public.set_updated_at();

alter table public.interviews enable row level security;

drop policy if exists "interviews_select_own" on public.interviews;
create policy "interviews_select_own" on public.interviews
  for select using (auth.uid() = recruiter_id);
drop policy if exists "interviews_insert_own" on public.interviews;
create policy "interviews_insert_own" on public.interviews
  for insert with check (auth.uid() = recruiter_id);
drop policy if exists "interviews_update_own" on public.interviews;
create policy "interviews_update_own" on public.interviews
  for update using (auth.uid() = recruiter_id) with check (auth.uid() = recruiter_id);
drop policy if exists "interviews_delete_own" on public.interviews;
create policy "interviews_delete_own" on public.interviews
  for delete using (auth.uid() = recruiter_id);

-- 9. Notifications table
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  recruiter_id uuid not null references public.profiles(id) on delete cascade,
  type text not null default 'info'
    check (type in ('upload_complete', 'analysis_complete', 'processing_failure', 'interview_reminder', 'pending_action', 'info')),
  title text not null,
  message text not null,
  entity_type text,
  entity_id text,
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_notifications_recruiter on public.notifications(recruiter_id, created_at desc);
create index if not exists idx_notifications_unread on public.notifications(recruiter_id, is_read) where is_read = false;

alter table public.notifications enable row level security;

drop policy if exists "notifications_select_own" on public.notifications;
create policy "notifications_select_own" on public.notifications
  for select using (auth.uid() = recruiter_id);
drop policy if exists "notifications_insert_own" on public.notifications;
create policy "notifications_insert_own" on public.notifications
  for insert with check (auth.uid() = recruiter_id);
drop policy if exists "notifications_update_own" on public.notifications;
create policy "notifications_update_own" on public.notifications
  for update using (auth.uid() = recruiter_id) with check (auth.uid() = recruiter_id);
drop policy if exists "notifications_delete_own" on public.notifications;
create policy "notifications_delete_own" on public.notifications
  for delete using (auth.uid() = recruiter_id);

-- 10. Immutable Audit Logs table (select + insert only, no update/delete)
create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  recruiter_id uuid not null references public.profiles(id) on delete cascade,
  action text not null,
  entity_type text not null,
  entity_id text,
  entity_name text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_audit_logs_recruiter on public.audit_logs(recruiter_id, created_at desc);
create index if not exists idx_audit_logs_entity on public.audit_logs(entity_type, entity_id);

alter table public.audit_logs enable row level security;

drop policy if exists "audit_logs_select_own" on public.audit_logs;
create policy "audit_logs_select_own" on public.audit_logs
  for select using (auth.uid() = recruiter_id);
drop policy if exists "audit_logs_insert_own" on public.audit_logs;
create policy "audit_logs_insert_own" on public.audit_logs
  for insert with check (auth.uid() = recruiter_id);

-- 11. Reusable Job Templates table
create table if not exists public.job_templates (
  id uuid primary key default gen_random_uuid(),
  recruiter_id uuid not null references public.profiles(id) on delete cascade,
  template_name text not null,
  category text,
  job_title text not null,
  department text,
  employment_type text,
  experience_min integer not null default 0,
  experience_max integer,
  description text not null default '',
  responsibilities text[] not null default '{}'::text[],
  required_skills text[] not null default '{}'::text[],
  preferred_skills text[] not null default '{}'::text[],
  qualifications text[] not null default '{}'::text[],
  generated_content jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_job_templates_recruiter on public.job_templates(recruiter_id, updated_at desc);

drop trigger if exists trg_job_templates_updated_at on public.job_templates;
create trigger trg_job_templates_updated_at
  before update on public.job_templates
  for each row execute function public.set_updated_at();

alter table public.job_templates enable row level security;

drop policy if exists "job_templates_select_own" on public.job_templates;
create policy "job_templates_select_own" on public.job_templates
  for select using (auth.uid() = recruiter_id);
drop policy if exists "job_templates_insert_own" on public.job_templates;
create policy "job_templates_insert_own" on public.job_templates
  for insert with check (auth.uid() = recruiter_id);
drop policy if exists "job_templates_update_own" on public.job_templates;
create policy "job_templates_update_own" on public.job_templates
  for update using (auth.uid() = recruiter_id) with check (auth.uid() = recruiter_id);
drop policy if exists "job_templates_delete_own" on public.job_templates;
create policy "job_templates_delete_own" on public.job_templates
  for delete using (auth.uid() = recruiter_id);

-- 12. Reload PostgREST schema cache so new tables and columns are immediately visible
notify pgrst, 'reload schema';
