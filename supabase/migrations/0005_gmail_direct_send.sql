-- HireFlow AI — Direct Gmail Sending Integration Migration (0005)
-- Additive, idempotent migration. Safe to run after 0001, 0002, 0003, and 0004 in the Supabase SQL Editor.
-- Creates recruiter_email_integrations and email_send_logs with strict RLS policies.

-- 1. Per-recruiter OAuth email integrations (refresh tokens stored encrypted at rest by the backend)
create table if not exists public.recruiter_email_integrations (
  id uuid primary key default gen_random_uuid(),
  recruiter_id uuid not null references public.profiles(id) on delete cascade,
  provider text not null default 'gmail' check (provider in ('gmail')),
  connected_email text,
  encrypted_refresh_token text,
  token_expires_at timestamptz,
  granted_scopes text[] not null default '{}'::text[],
  connection_status text not null default 'disconnected'
    check (connection_status in ('connected', 'disconnected', 'expired', 'revoked', 'error')),
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (recruiter_id, provider)
);

create index if not exists idx_recruiter_email_integrations_recruiter
  on public.recruiter_email_integrations (recruiter_id);

drop trigger if exists trg_recruiter_email_integrations_updated_at on public.recruiter_email_integrations;
create trigger trg_recruiter_email_integrations_updated_at
  before update on public.recruiter_email_integrations
  for each row execute function public.set_updated_at();

alter table public.recruiter_email_integrations enable row level security;

-- Lock down direct browser access to encrypted_refresh_token:
-- Authenticated clients can see only non-sensitive metadata via backend endpoints;
-- RLS restricts rows strictly to the owning recruiter.
drop policy if exists "recruiter_email_integrations_select_own" on public.recruiter_email_integrations;
create policy "recruiter_email_integrations_select_own"
  on public.recruiter_email_integrations
  for select using (auth.uid() = recruiter_id);

drop policy if exists "recruiter_email_integrations_insert_own" on public.recruiter_email_integrations;
create policy "recruiter_email_integrations_insert_own"
  on public.recruiter_email_integrations
  for insert with check (auth.uid() = recruiter_id);

drop policy if exists "recruiter_email_integrations_update_own" on public.recruiter_email_integrations;
create policy "recruiter_email_integrations_update_own"
  on public.recruiter_email_integrations
  for update using (auth.uid() = recruiter_id) with check (auth.uid() = recruiter_id);

drop policy if exists "recruiter_email_integrations_delete_own" on public.recruiter_email_integrations;
create policy "recruiter_email_integrations_delete_own"
  on public.recruiter_email_integrations
  for delete using (auth.uid() = recruiter_id);

-- Prevent direct anon/authenticated table reads of the encrypted token column
revoke select (encrypted_refresh_token) on public.recruiter_email_integrations from anon, authenticated;

-- 2. Email send logs (delivery/acceptance records; never stores OAuth tokens or secrets)
create table if not exists public.email_send_logs (
  id uuid primary key default gen_random_uuid(),
  recruiter_id uuid not null references public.profiles(id) on delete cascade,
  candidate_id uuid references public.candidates(id) on delete set null,
  job_id uuid references public.jobs(id) on delete set null,
  email_draft_id uuid references public.email_drafts(id) on delete set null,
  draft_type text,
  recipient_email text not null,
  sender_email text not null,
  subject text not null,
  body_snapshot text,
  provider text not null default 'gmail' check (provider in ('gmail')),
  provider_message_id text,
  idempotency_key text,
  send_status text not null default 'pending'
    check (send_status in ('pending', 'sending', 'sent', 'failed')),
  error_message text,
  sent_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_email_send_logs_recruiter_created
  on public.email_send_logs (recruiter_id, created_at desc);
create index if not exists idx_email_send_logs_candidate
  on public.email_send_logs (candidate_id);
create index if not exists idx_email_send_logs_draft
  on public.email_send_logs (email_draft_id);
create unique index if not exists idx_email_send_logs_idempotency
  on public.email_send_logs (recruiter_id, idempotency_key)
  where idempotency_key is not null;

alter table public.email_send_logs enable row level security;

drop policy if exists "email_send_logs_select_own" on public.email_send_logs;
create policy "email_send_logs_select_own"
  on public.email_send_logs
  for select using (auth.uid() = recruiter_id);

drop policy if exists "email_send_logs_insert_own" on public.email_send_logs;
create policy "email_send_logs_insert_own"
  on public.email_send_logs
  for insert with check (auth.uid() = recruiter_id);

drop policy if exists "email_send_logs_update_own" on public.email_send_logs;
create policy "email_send_logs_update_own"
  on public.email_send_logs
  for update using (auth.uid() = recruiter_id) with check (auth.uid() = recruiter_id);

-- Reload PostgREST schema cache so new tables are immediately visible
notify pgrst, 'reload schema';
