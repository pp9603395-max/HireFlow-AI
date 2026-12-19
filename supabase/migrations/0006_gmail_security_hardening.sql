-- HireFlow AI — Gmail Integration Security Hardening Migration (0006)
-- Safe, idempotent, non-destructive migration. Preserves all existing rows and tables.
-- Run in the Supabase SQL Editor AFTER 0005_gmail_direct_send.sql.
--
-- Why this migration is needed:
-- In PostgreSQL, a table-level GRANT SELECT (applied by Supabase default privileges to
-- `anon` and `authenticated` for tables in `public`) overrides a column-level
-- `REVOKE SELECT (encrypted_refresh_token)`. This migration explicitly revokes table-level
-- grants and grants SELECT only on non-secret columns to `authenticated`, while keeping all
-- token writes and delivery log mutations strictly server-side via `service_role`.

-- 1. Harden public.recruiter_email_integrations
alter table public.recruiter_email_integrations enable row level security;

-- Remove all table-level privileges from public, anon, and authenticated
revoke all on table public.recruiter_email_integrations from public, anon, authenticated;

-- Allow authenticated recruiters to SELECT only non-secret metadata columns (strictly excluding encrypted_refresh_token)
grant select (
  id,
  recruiter_id,
  provider,
  connected_email,
  token_expires_at,
  granted_scopes,
  connection_status,
  last_error,
  created_at,
  updated_at
) on table public.recruiter_email_integrations to authenticated;

-- Ensure server-side backend (service_role) retains full access for OAuth connect/callback/refresh/disconnect
grant select, insert, update, delete on table public.recruiter_email_integrations to service_role;

-- Keep strict row-level ownership SELECT policy; remove direct client write policies
drop policy if exists "recruiter_email_integrations_select_own" on public.recruiter_email_integrations;
create policy "recruiter_email_integrations_select_own"
  on public.recruiter_email_integrations
  for select
  to authenticated
  using (auth.uid() = recruiter_id);

drop policy if exists "recruiter_email_integrations_insert_own" on public.recruiter_email_integrations;
drop policy if exists "recruiter_email_integrations_update_own" on public.recruiter_email_integrations;
drop policy if exists "recruiter_email_integrations_delete_own" on public.recruiter_email_integrations;

-- Safe non-secret view inheriting invoker privileges and RLS (never exposes encrypted_refresh_token)
create or replace view public.recruiter_email_integrations_public
with (security_invoker = true) as
select
  id,
  recruiter_id,
  provider,
  connected_email,
  token_expires_at,
  granted_scopes,
  connection_status,
  last_error,
  created_at,
  updated_at
from public.recruiter_email_integrations;

revoke all on public.recruiter_email_integrations_public from public, anon;
grant select on public.recruiter_email_integrations_public to authenticated, service_role;

-- 2. Harden public.email_send_logs (read-only for authenticated owner; writes strictly server-side)
alter table public.email_send_logs enable row level security;

revoke all on table public.email_send_logs from public, anon, authenticated;
grant select on table public.email_send_logs to authenticated;
grant select, insert, update, delete on table public.email_send_logs to service_role;

drop policy if exists "email_send_logs_select_own" on public.email_send_logs;
create policy "email_send_logs_select_own"
  on public.email_send_logs
  for select
  to authenticated
  using (auth.uid() = recruiter_id);

drop policy if exists "email_send_logs_insert_own" on public.email_send_logs;
drop policy if exists "email_send_logs_update_own" on public.email_send_logs;
drop policy if exists "email_send_logs_delete_own" on public.email_send_logs;

-- Refresh PostgREST schema cache
notify pgrst, 'reload schema';
