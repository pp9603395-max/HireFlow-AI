-- HireFlow AI — Migration 0002: Persistent Interview Questions, Email Drafts & Job Posting Metadata
-- Run this AFTER 0001_initial_schema.sql in the Supabase SQL Editor.
-- Safe and non-destructive: preserves all existing tables and recruiter data.

create extension if not exists "pgcrypto";

-- Ensure helper trigger function exists (safe if 0001 already created it)
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- Optional metadata column on job_postings for saved posting selectors & platform context
alter table public.job_postings
  add column if not exists posting_title text,
  add column if not exists metadata jsonb not null default '{}'::jsonb;

-- Backfill empty profile emails from auth.users when missing (never overwrites existing emails)
update public.profiles p
set email = lower(trim(u.email))
from auth.users u
where p.id = u.id
  and (p.email is null or trim(p.email) = '')
  and u.email is not null
  and trim(u.email) <> '';

-- 10. INTERVIEW QUESTION SETS (persistent candidate- and job-specific sets)
create table if not exists public.interview_question_sets (
  id uuid primary key default gen_random_uuid(),
  candidate_id uuid not null references public.candidates (id) on delete cascade,
  job_id uuid not null references public.jobs (id) on delete cascade,
  recruiter_id uuid not null references public.profiles (id) on delete cascade,
  questions jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_interview_qsets_candidate_id on public.interview_question_sets (candidate_id);
create index if not exists idx_interview_qsets_job_id on public.interview_question_sets (job_id);
create index if not exists idx_interview_qsets_recruiter_id on public.interview_question_sets (recruiter_id);

drop trigger if exists interview_question_sets_set_updated_at on public.interview_question_sets;
create trigger interview_question_sets_set_updated_at
before update on public.interview_question_sets
for each row execute function public.set_updated_at();

-- 11. EMAIL DRAFTS (persistent outreach, shortlist confirmation, rejection, and follow-up drafts)
create table if not exists public.email_drafts (
  id uuid primary key default gen_random_uuid(),
  candidate_id uuid not null references public.candidates (id) on delete cascade,
  job_id uuid not null references public.jobs (id) on delete cascade,
  recruiter_id uuid not null references public.profiles (id) on delete cascade,
  draft_type text not null check (draft_type in ('outreach', 'shortlist_confirmation', 'rejection', 'follow_up')),
  subject text not null,
  body text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_email_drafts_candidate_id on public.email_drafts (candidate_id);
create index if not exists idx_email_drafts_job_id on public.email_drafts (job_id);
create index if not exists idx_email_drafts_recruiter_id on public.email_drafts (recruiter_id);
create index if not exists idx_email_drafts_type on public.email_drafts (candidate_id, draft_type);

drop trigger if exists email_drafts_set_updated_at on public.email_drafts;
create trigger email_drafts_set_updated_at
before update on public.email_drafts
for each row execute function public.set_updated_at();

-- Enable Row Level Security
alter table public.interview_question_sets enable row level security;
alter table public.email_drafts enable row level security;

-- interview_question_sets RLS
drop policy if exists "interview_qsets_select_own" on public.interview_question_sets;
create policy "interview_qsets_select_own" on public.interview_question_sets
  for select using (auth.uid() = recruiter_id);
drop policy if exists "interview_qsets_insert_own" on public.interview_question_sets;
create policy "interview_qsets_insert_own" on public.interview_question_sets
  for insert with check (auth.uid() = recruiter_id);
drop policy if exists "interview_qsets_update_own" on public.interview_question_sets;
create policy "interview_qsets_update_own" on public.interview_question_sets
  for update using (auth.uid() = recruiter_id) with check (auth.uid() = recruiter_id);
drop policy if exists "interview_qsets_delete_own" on public.interview_question_sets;
create policy "interview_qsets_delete_own" on public.interview_question_sets
  for delete using (auth.uid() = recruiter_id);

-- email_drafts RLS
drop policy if exists "email_drafts_select_own" on public.email_drafts;
create policy "email_drafts_select_own" on public.email_drafts
  for select using (auth.uid() = recruiter_id);
drop policy if exists "email_drafts_insert_own" on public.email_drafts;
create policy "email_drafts_insert_own" on public.email_drafts
  for insert with check (auth.uid() = recruiter_id);
drop policy if exists "email_drafts_update_own" on public.email_drafts;
create policy "email_drafts_update_own" on public.email_drafts
  for update using (auth.uid() = recruiter_id) with check (auth.uid() = recruiter_id);
drop policy if exists "email_drafts_delete_own" on public.email_drafts;
create policy "email_drafts_delete_own" on public.email_drafts
  for delete using (auth.uid() = recruiter_id);
