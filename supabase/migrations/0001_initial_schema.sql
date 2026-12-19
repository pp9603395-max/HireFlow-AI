-- HireFlow AI — Supabase PostgreSQL Initial Schema & RLS Migration
-- Run this script in the Supabase SQL Editor (or via `supabase db push`).
-- All tables strictly enforce Row Level Security (RLS) scoped to the authenticated recruiter.

-- Extensions
create extension if not exists "pgcrypto";

-- Helper trigger function for updated_at timestamps
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- 1. PROFILES
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text,
  email text not null,
  company_name text,
  default_scoring_weights jsonb not null default '{"skills": 35, "experience": 25, "projects": 20, "education": 10, "preferredSkills": 10}'::jsonb,
  default_score_thresholds jsonb not null default '{"strongFit": 80, "potential": 60}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at
before update on public.profiles
for each row execute function public.set_updated_at();

-- Automatically provision a profile row on auth.users signup
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, full_name, email)
  values (
    new.id,
    coalesce(
      nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
      nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
      'Recruiter'
    ),
    coalesce(lower(trim(new.email)), '')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_user();

-- 2. JOBS
create table if not exists public.jobs (
  id uuid primary key default gen_random_uuid(),
  recruiter_id uuid not null references public.profiles (id) on delete cascade,
  title text not null,
  company_name text,
  department text,
  location text,
  employment_type text default 'Full-time',
  experience_min integer not null default 0 check (experience_min >= 0),
  experience_max integer check (experience_max is null or experience_max >= experience_min),
  description text not null,
  responsibilities text[] not null default '{}',
  required_skills text[] not null default '{}',
  preferred_skills text[] not null default '{}',
  qualifications text[] not null default '{}',
  salary_info text,
  benefits text,
  scoring_weights jsonb not null default '{"skills": 35, "experience": 25, "projects": 20, "education": 10, "preferredSkills": 10}'::jsonb,
  score_thresholds jsonb not null default '{"strongFit": 80, "potential": 60}'::jsonb,
  status text not null default 'open' check (status in ('draft', 'open', 'paused', 'closed')),
  is_sample boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_jobs_recruiter_id on public.jobs (recruiter_id);
create index if not exists idx_jobs_status on public.jobs (status);
create index if not exists idx_jobs_created_at on public.jobs (created_at desc);

drop trigger if exists jobs_set_updated_at on public.jobs;
create trigger jobs_set_updated_at
before update on public.jobs
for each row execute function public.set_updated_at();

-- 3. RESUME BATCHES
create table if not exists public.resume_batches (
  id uuid primary key default gen_random_uuid(),
  recruiter_id uuid not null references public.profiles (id) on delete cascade,
  job_id uuid not null references public.jobs (id) on delete cascade,
  batch_name text not null,
  total_files integer not null default 0 check (total_files >= 0),
  processed_files integer not null default 0 check (processed_files >= 0),
  failed_files integer not null default 0 check (failed_files >= 0),
  status text not null default 'pending' check (status in ('pending', 'processing', 'completed', 'partial_failure', 'failed')),
  is_sample boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_resume_batches_recruiter_id on public.resume_batches (recruiter_id);
create index if not exists idx_resume_batches_job_id on public.resume_batches (job_id);

drop trigger if exists resume_batches_set_updated_at on public.resume_batches;
create trigger resume_batches_set_updated_at
before update on public.resume_batches
for each row execute function public.set_updated_at();

-- 4. CANDIDATES
create table if not exists public.candidates (
  id uuid primary key default gen_random_uuid(),
  recruiter_id uuid not null references public.profiles (id) on delete cascade,
  job_id uuid not null references public.jobs (id) on delete cascade,
  batch_id uuid references public.resume_batches (id) on delete set null,
  name text not null,
  email text,
  phone text,
  file_name text not null,
  file_size integer,
  mime_type text,
  file_hash text,
  resume_storage_path text,
  raw_text text,
  extracted_data jsonb,
  processing_status text not null default 'uploaded' check (processing_status in ('uploaded', 'extracting', 'extracted', 'analyzing', 'analyzed', 'failed')),
  error_message text,
  current_stage text not null default 'Uploaded' check (current_stage in ('Uploaded', 'Analyzed', 'Shortlisted', 'Interview', 'Selected', 'Declined')),
  is_sample boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_candidates_recruiter_id on public.candidates (recruiter_id);
create index if not exists idx_candidates_job_id on public.candidates (job_id);
create index if not exists idx_candidates_batch_id on public.candidates (batch_id);
create index if not exists idx_candidates_stage on public.candidates (current_stage);
create index if not exists idx_candidates_file_hash on public.candidates (job_id, file_hash);

drop trigger if exists candidates_set_updated_at on public.candidates;
create trigger candidates_set_updated_at
before update on public.candidates
for each row execute function public.set_updated_at();

-- 5. CANDIDATE ANALYSES
create table if not exists public.candidate_analyses (
  id uuid primary key default gen_random_uuid(),
  candidate_id uuid not null references public.candidates (id) on delete cascade,
  job_id uuid not null references public.jobs (id) on delete cascade,
  recruiter_id uuid not null references public.profiles (id) on delete cascade,
  overall_score numeric(5, 2) not null check (overall_score >= 0 and overall_score <= 100),
  skill_score numeric(5, 2) not null check (skill_score >= 0 and skill_score <= 100),
  experience_score numeric(5, 2) not null check (experience_score >= 0 and experience_score <= 100),
  project_score numeric(5, 2) not null check (project_score >= 0 and project_score <= 100),
  education_score numeric(5, 2) not null check (education_score >= 0 and education_score <= 100),
  preferred_skill_score numeric(5, 2) not null check (preferred_skill_score >= 0 and preferred_skill_score <= 100),
  matched_skills jsonb not null default '[]'::jsonb,
  partial_matches jsonb not null default '[]'::jsonb,
  missing_skills jsonb not null default '[]'::jsonb,
  matched_preferred_skills jsonb not null default '[]'::jsonb,
  strengths jsonb not null default '[]'::jsonb,
  gaps jsonb not null default '[]'::jsonb,
  evidence jsonb not null default '{}'::jsonb,
  recommendation text not null check (recommendation in ('Strong Fit', 'Potential', 'Skip')),
  confidence_notes text[] not null default '{}',
  scoring_weights jsonb not null default '{"skills": 35, "experience": 25, "projects": 20, "education": 10, "preferredSkills": 10}'::jsonb,
  analysis_version text not null default '1.0.0',
  created_at timestamptz not null default now()
);

create index if not exists idx_candidate_analyses_candidate_id on public.candidate_analyses (candidate_id);
create index if not exists idx_candidate_analyses_job_id on public.candidate_analyses (job_id);
create index if not exists idx_candidate_analyses_recruiter_id on public.candidate_analyses (recruiter_id);
create index if not exists idx_candidate_analyses_score on public.candidate_analyses (job_id, overall_score desc);

-- 6. CANDIDATE STATUS HISTORY
create table if not exists public.candidate_status_history (
  id uuid primary key default gen_random_uuid(),
  candidate_id uuid not null references public.candidates (id) on delete cascade,
  recruiter_id uuid not null references public.profiles (id) on delete cascade,
  previous_status text,
  new_status text not null check (new_status in ('Uploaded', 'Analyzed', 'Shortlisted', 'Interview', 'Selected', 'Declined')),
  notes text,
  created_at timestamptz not null default now()
);

create index if not exists idx_status_history_candidate_id on public.candidate_status_history (candidate_id);
create index if not exists idx_status_history_recruiter_id on public.candidate_status_history (recruiter_id);

-- 7. RECRUITER NOTES
create table if not exists public.recruiter_notes (
  id uuid primary key default gen_random_uuid(),
  candidate_id uuid not null references public.candidates (id) on delete cascade,
  recruiter_id uuid not null references public.profiles (id) on delete cascade,
  note text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_recruiter_notes_candidate_id on public.recruiter_notes (candidate_id);

-- 8. JOB POSTINGS (generated JDs and platform recommendations)
create table if not exists public.job_postings (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.jobs (id) on delete cascade,
  recruiter_id uuid not null references public.profiles (id) on delete cascade,
  generated_content jsonb not null,
  platform_recommendations jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_job_postings_job_id on public.job_postings (job_id);
create index if not exists idx_job_postings_recruiter_id on public.job_postings (recruiter_id);

drop trigger if exists job_postings_set_updated_at on public.job_postings;
create trigger job_postings_set_updated_at
before update on public.job_postings
for each row execute function public.set_updated_at();

-- 9. RECRUITMENT PLATFORMS (shared reference catalog, read-only for recruiters)
create table if not exists public.recruitment_platforms (
  id uuid primary key default gen_random_uuid(),
  platform_name text not null unique,
  official_url text not null,
  posting_url text not null,
  audience text not null,
  supported_categories text[] not null default '{}',
  experience_levels text[] not null default '{}',
  geographic_coverage text not null,
  advantages text[] not null default '{}',
  limitations text[] not null default '{}',
  verified_pricing text,
  last_verified_at date not null default current_date
);

-- Seed verified platform catalog (no fabricated pricing or reach statistics)
insert into public.recruitment_platforms (
  platform_name,
  official_url,
  posting_url,
  audience,
  supported_categories,
  experience_levels,
  geographic_coverage,
  advantages,
  limitations,
  verified_pricing,
  last_verified_at
) values
  (
    'LinkedIn',
    'https://www.linkedin.com',
    'https://www.linkedin.com/talent/post-a-job',
    'Working professionals, mid-to-senior specialists, technical leaders, and passive candidates',
    array['Engineering', 'Product', 'Design', 'Data & AI', 'Sales', 'Marketing', 'Finance', 'Operations', 'Executive'],
    array['Entry-level', 'Mid-level', 'Senior', 'Lead', 'Executive'],
    'Global',
    array['Strong reach for experienced and passive candidates', 'Rich career history and mutual-network context', 'Widely used for B2B, SaaS, and leadership hiring'],
    array['Higher competition for inbox attention', 'Paid promotion often needed for high-volume roles', 'Pricing varies by role and region'],
    'Varies by region and promotion budget; verify on LinkedIn Talent Solutions',
    '2026-12-01'
  ),
  (
    'Naukri',
    'https://www.naukri.com',
    'https://www.naukri.com/recruit',
    'Active job seekers across IT, engineering, corporate, and operations roles in India',
    array['Software Engineering', 'IT Services', 'Data & Analytics', 'Sales', 'Operations', 'Finance', 'HR'],
    array['Fresher', 'Entry-level', 'Mid-level', 'Senior', 'Lead'],
    'India (primary)',
    array['Deep candidate database for India-based roles', 'Structured resume filters including notice period and location', 'High active-seeker application volume'],
    array['Heavy inbound volume requires thorough screening', 'Limited reach outside India', 'Enterprise subscription pricing varies by plan'],
    'Contact vendor / check Naukri Recruiter portal for current plans',
    '2026-12-01'
  ),
  (
    'Indeed',
    'https://www.indeed.com',
    'https://employers.indeed.com',
    'Broad spectrum of active job seekers from entry-level and campus hires to experienced roles',
    array['Engineering', 'Product', 'Operations', 'Customer Support', 'Retail', 'Healthcare', 'Finance', 'Generalist'],
    array['Internship', 'Fresher', 'Entry-level', 'Mid-level', 'Senior'],
    'Global (strong in North America, Europe, India, APAC)',
    array['Wide cross-industry reach', 'Supports free standard listings in eligible markets', 'Straightforward application flow for high-volume roles'],
    array['Application quality can vary widely on broad roles', 'Sponsored placement costs depend on market demand'],
    'Free and sponsored options available; verify current rates on employers.indeed.com',
    '2026-12-01'
  ),
  (
    'Internshala',
    'https://internshala.com',
    'https://internshala.com/hire-talent',
    'College students, recent graduates, interns, and early-career talent in India',
    array['Internships', 'Fresher Roles', 'Software Development', 'Design', 'Content', 'Marketing', 'Data Science'],
    array['Internship', 'Fresher', 'Entry-level'],
    'India (primary)',
    array['Focused audience of students and recent graduates', 'Built-in screening questions for internship cohorts', 'Strong adoption across Indian universities'],
    array['Not suited for experienced or senior leadership roles', 'Geographic reach primarily focused on India'],
    'Check internshala.com/hire-talent for current employer listing plans',
    '2026-12-01'
  ),
  (
    'Wellfound',
    'https://wellfound.com',
    'https://wellfound.com/recruit',
    'Startup-oriented engineers, designers, product managers, and founding-team operators',
    array['Startups', 'Software Engineering', 'Product', 'Design', 'Growth', 'AI/ML', 'Operations'],
    array['Entry-level', 'Mid-level', 'Senior', 'Lead', 'Founding'],
    'Global (strong in US, India, Europe startup hubs)',
    array['Candidates explicitly interested in startup environments', 'Transparent role expectations including equity context', 'Direct messaging workflow with founders and hiring managers'],
    array['Smaller pool for traditional enterprise or non-tech roles', 'Best suited for tech startups and product companies'],
    'Free and paid tiers available; verify current pricing on wellfound.com/recruit',
    '2026-12-01'
  ),
  (
    'Foundit',
    'https://www.foundit.in',
    'https://recruiter.foundit.in',
    'Mid-to-senior corporate, IT, engineering, and business professionals across India and APAC',
    array['IT & Software', 'Engineering', 'BFSI', 'Consulting', 'Sales', 'Operations', 'Supply Chain'],
    array['Entry-level', 'Mid-level', 'Senior', 'Lead'],
    'India, Southeast Asia, and Middle East',
    array['Strong presence in APAC and Middle East markets', 'Established resume search for enterprise and IT roles', 'Useful complementary channel alongside Naukri and LinkedIn'],
    array['Lower awareness in North America and Europe', 'Pricing is plan-based through recruiter portal'],
    'Plan-based; check recruiter.foundit.in for current pricing',
    '2026-12-01'
  ),
  (
    'Glassdoor',
    'https://www.glassdoor.com',
    'https://www.glassdoor.com/employers',
    'Research-driven candidates evaluating employer culture, reviews, and compensation transparency',
    array['Engineering', 'Product', 'Design', 'Corporate', 'Finance', 'Marketing', 'Operations'],
    array['Entry-level', 'Mid-level', 'Senior', 'Lead', 'Executive'],
    'Global (strongest in North America and Western Europe)',
    array['Reaches candidates actively researching employer brand', 'Pairs job listings with company reviews and culture profile', 'Often syndicated with Indeed employer ecosystem'],
    array['Less effective if company profile lacks reviews or content', 'Employer branding tools typically require paid plans'],
    'Check glassdoor.com/employers for current posting options',
    '2026-12-01'
  )
on conflict (platform_name) do update set
  official_url = excluded.official_url,
  posting_url = excluded.posting_url,
  audience = excluded.audience,
  supported_categories = excluded.supported_categories,
  experience_levels = excluded.experience_levels,
  geographic_coverage = excluded.geographic_coverage,
  advantages = excluded.advantages,
  limitations = excluded.limitations,
  verified_pricing = excluded.verified_pricing,
  last_verified_at = excluded.last_verified_at;

-- ============================================================
-- ROW LEVEL SECURITY (RLS) POLICIES
-- ============================================================

alter table public.profiles enable row level security;
alter table public.jobs enable row level security;
alter table public.resume_batches enable row level security;
alter table public.candidates enable row level security;
alter table public.candidate_analyses enable row level security;
alter table public.candidate_status_history enable row level security;
alter table public.recruiter_notes enable row level security;
alter table public.job_postings enable row level security;
alter table public.recruitment_platforms enable row level security;

-- profiles
drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own" on public.profiles
  for select using (auth.uid() = id);
drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own" on public.profiles
  for insert with check (auth.uid() = id);
drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own" on public.profiles
  for update using (auth.uid() = id) with check (auth.uid() = id);

-- jobs
drop policy if exists "jobs_select_own" on public.jobs;
create policy "jobs_select_own" on public.jobs
  for select using (auth.uid() = recruiter_id);
drop policy if exists "jobs_insert_own" on public.jobs;
create policy "jobs_insert_own" on public.jobs
  for insert with check (auth.uid() = recruiter_id);
drop policy if exists "jobs_update_own" on public.jobs;
create policy "jobs_update_own" on public.jobs
  for update using (auth.uid() = recruiter_id) with check (auth.uid() = recruiter_id);
drop policy if exists "jobs_delete_own" on public.jobs;
create policy "jobs_delete_own" on public.jobs
  for delete using (auth.uid() = recruiter_id);

-- resume_batches
drop policy if exists "batches_select_own" on public.resume_batches;
create policy "batches_select_own" on public.resume_batches
  for select using (auth.uid() = recruiter_id);
drop policy if exists "batches_insert_own" on public.resume_batches;
create policy "batches_insert_own" on public.resume_batches
  for insert with check (auth.uid() = recruiter_id);
drop policy if exists "batches_update_own" on public.resume_batches;
create policy "batches_update_own" on public.resume_batches
  for update using (auth.uid() = recruiter_id) with check (auth.uid() = recruiter_id);
drop policy if exists "batches_delete_own" on public.resume_batches;
create policy "batches_delete_own" on public.resume_batches
  for delete using (auth.uid() = recruiter_id);

-- candidates
drop policy if exists "candidates_select_own" on public.candidates;
create policy "candidates_select_own" on public.candidates
  for select using (auth.uid() = recruiter_id);
drop policy if exists "candidates_insert_own" on public.candidates;
create policy "candidates_insert_own" on public.candidates
  for insert with check (auth.uid() = recruiter_id);
drop policy if exists "candidates_update_own" on public.candidates;
create policy "candidates_update_own" on public.candidates
  for update using (auth.uid() = recruiter_id) with check (auth.uid() = recruiter_id);
drop policy if exists "candidates_delete_own" on public.candidates;
create policy "candidates_delete_own" on public.candidates
  for delete using (auth.uid() = recruiter_id);

-- candidate_analyses
drop policy if exists "analyses_select_own" on public.candidate_analyses;
create policy "analyses_select_own" on public.candidate_analyses
  for select using (auth.uid() = recruiter_id);
drop policy if exists "analyses_insert_own" on public.candidate_analyses;
create policy "analyses_insert_own" on public.candidate_analyses
  for insert with check (auth.uid() = recruiter_id);
drop policy if exists "analyses_update_own" on public.candidate_analyses;
create policy "analyses_update_own" on public.candidate_analyses
  for update using (auth.uid() = recruiter_id) with check (auth.uid() = recruiter_id);
drop policy if exists "analyses_delete_own" on public.candidate_analyses;
create policy "analyses_delete_own" on public.candidate_analyses
  for delete using (auth.uid() = recruiter_id);

-- candidate_status_history
drop policy if exists "status_history_select_own" on public.candidate_status_history;
create policy "status_history_select_own" on public.candidate_status_history
  for select using (auth.uid() = recruiter_id);
drop policy if exists "status_history_insert_own" on public.candidate_status_history;
create policy "status_history_insert_own" on public.candidate_status_history
  for insert with check (auth.uid() = recruiter_id);

-- recruiter_notes
drop policy if exists "notes_select_own" on public.recruiter_notes;
create policy "notes_select_own" on public.recruiter_notes
  for select using (auth.uid() = recruiter_id);
drop policy if exists "notes_insert_own" on public.recruiter_notes;
create policy "notes_insert_own" on public.recruiter_notes
  for insert with check (auth.uid() = recruiter_id);
drop policy if exists "notes_delete_own" on public.recruiter_notes;
create policy "notes_delete_own" on public.recruiter_notes
  for delete using (auth.uid() = recruiter_id);

-- job_postings
drop policy if exists "job_postings_select_own" on public.job_postings;
create policy "job_postings_select_own" on public.job_postings
  for select using (auth.uid() = recruiter_id);
drop policy if exists "job_postings_insert_own" on public.job_postings;
create policy "job_postings_insert_own" on public.job_postings
  for insert with check (auth.uid() = recruiter_id);
drop policy if exists "job_postings_update_own" on public.job_postings;
create policy "job_postings_update_own" on public.job_postings
  for update using (auth.uid() = recruiter_id) with check (auth.uid() = recruiter_id);
drop policy if exists "job_postings_delete_own" on public.job_postings;
create policy "job_postings_delete_own" on public.job_postings
  for delete using (auth.uid() = recruiter_id);

-- recruitment_platforms (read-only reference data for authenticated users)
drop policy if exists "platforms_select_authenticated" on public.recruitment_platforms;
create policy "platforms_select_authenticated" on public.recruitment_platforms
  for select to authenticated using (true);

-- ============================================================
-- PRIVATE SUPABASE STORAGE BUCKET FOR RESUMES
-- ============================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'resumes',
  'resumes',
  false,
  10485760,
  array[
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ]
)
on conflict (id) do update set
  public = false,
  file_size_limit = 10485760,
  allowed_mime_types = array[
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ];

-- Confine storage objects strictly to each recruiter's own folder: {auth.uid()}/...
drop policy if exists "resumes_select_own" on storage.objects;
create policy "resumes_select_own" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'resumes'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "resumes_insert_own" on storage.objects;
create policy "resumes_insert_own" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'resumes'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "resumes_update_own" on storage.objects;
create policy "resumes_update_own" on storage.objects
  for update to authenticated
  using (
    bucket_id = 'resumes'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'resumes'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "resumes_delete_own" on storage.objects;
create policy "resumes_delete_own" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'resumes'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
