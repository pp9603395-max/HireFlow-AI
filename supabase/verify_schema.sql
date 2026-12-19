-- HireFlow AI — Read-only Supabase Database Verification Script
-- Run in Supabase SQL Editor after executing migrations 0001, 0002, 0003, 0004, and 0005.

-- 1. Expected application tables & Row Level Security status
select
  t.table_name,
  c.relrowsecurity as rls_enabled,
  (
    select count(*)
    from pg_policies p
    where p.schemaname = 'public' and p.tablename = t.table_name
  ) as policy_count
from information_schema.tables t
join pg_class c
  on c.relname = t.table_name
join pg_namespace n
  on n.oid = c.relnamespace and n.nspname = t.table_schema
where t.table_schema = 'public'
  and t.table_name in (
    'profiles',
    'jobs',
    'resume_batches',
    'candidates',
    'candidate_analyses',
    'candidate_status_history',
    'recruiter_notes',
    'job_postings',
    'recruitment_platforms',
    'interview_question_sets',
    'email_drafts',
    'interviews',
    'notifications',
    'audit_logs',
    'job_templates',
    'recruiter_email_integrations',
    'email_send_logs'
  )
order by t.table_name;

-- 2. Foreign key relationships in public schema
select
  tc.table_name,
  kcu.column_name,
  ccu.table_name as foreign_table_name,
  ccu.column_name as foreign_column_name
from information_schema.table_constraints tc
join information_schema.key_column_usage kcu
  on tc.constraint_name = kcu.constraint_name and tc.table_schema = kcu.table_schema
join information_schema.constraint_column_usage ccu
  on ccu.constraint_name = tc.constraint_name and ccu.table_schema = tc.table_schema
where tc.constraint_type = 'FOREIGN KEY'
  and tc.table_schema = 'public'
order by tc.table_name, kcu.column_name;

-- 3. Indexes on HireFlow AI tables
select tablename, indexname
from pg_indexes
where schemaname = 'public'
  and tablename in (
    'profiles',
    'jobs',
    'resume_batches',
    'candidates',
    'candidate_analyses',
    'candidate_status_history',
    'recruiter_notes',
    'job_postings',
    'recruitment_platforms',
    'interview_question_sets',
    'email_drafts',
    'recruiter_email_integrations',
    'email_send_logs'
  )
order by tablename, indexname;

-- 4. Private Storage bucket verification (expected: public = false)
select id, name, public, file_size_limit, allowed_mime_types
from storage.buckets
where id = 'resumes';

-- 5. Storage RLS policies for resumes bucket
select policyname, cmd, roles
from pg_policies
where schemaname = 'storage'
  and tablename = 'objects'
  and policyname like 'resumes_%'
order by policyname;

-- 6. Seeded verified recruitment platforms (expected: 7 rows)
select count(*) as platform_count from public.recruitment_platforms;
select platform_name, official_url, posting_url, last_verified_at
from public.recruitment_platforms
order by platform_name;

-- 7. Column-level SELECT privilege audit on recruiter_email_integrations
-- Expected after 0006_gmail_security_hardening.sql:
--   anon_can_select = false for ALL columns
--   authenticated_can_select = false for encrypted_refresh_token, true for non-secret metadata columns
select
  a.attname as column_name,
  has_column_privilege('anon', 'public.recruiter_email_integrations', a.attname, 'SELECT') as anon_can_select,
  has_column_privilege('authenticated', 'public.recruiter_email_integrations', a.attname, 'SELECT') as authenticated_can_select,
  has_column_privilege('service_role', 'public.recruiter_email_integrations', a.attname, 'SELECT') as service_role_can_select
from pg_attribute a
join pg_class c on c.oid = a.attrelid
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname = 'recruiter_email_integrations'
  and a.attnum > 0
  and not a.attisdropped
order by a.attnum;

-- 8. Table-level privilege audit for Gmail tables (expected after 0006: no client writes)
select
  t.table_name,
  r.role_name,
  has_table_privilege(r.role_name, 'public.' || t.table_name, 'SELECT') as tbl_select,
  has_table_privilege(r.role_name, 'public.' || t.table_name, 'INSERT') as tbl_insert,
  has_table_privilege(r.role_name, 'public.' || t.table_name, 'UPDATE') as tbl_update,
  has_table_privilege(r.role_name, 'public.' || t.table_name, 'DELETE') as tbl_delete
from (values ('recruiter_email_integrations'), ('email_send_logs')) as t(table_name)
cross join (values ('anon'), ('authenticated'), ('service_role')) as r(role_name)
order by t.table_name, r.role_name;

-- 9. Detailed RLS policies for Gmail tables
select tablename, policyname, cmd, roles, qual, with_check
from pg_policies
where schemaname = 'public'
  and tablename in ('recruiter_email_integrations', 'email_send_logs')
order by tablename, policyname;

-- 10. Confirm email_drafts communication upgrade columns (0004)
select column_name, data_type, is_nullable, column_default
from information_schema.columns
where table_schema = 'public'
  and table_name = 'email_drafts'
order by ordinal_position;

