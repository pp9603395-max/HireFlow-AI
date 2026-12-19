-- HireFlow AI — Communication Workspace Upgrade Migration (0004)
-- Additive, idempotent migration. Safe to run after 0001, 0002, and 0003 in the Supabase SQL Editor.
-- Enhances public.email_drafts without creating duplicate tables.

alter table public.email_drafts
  add column if not exists tone text not null default 'professional',
  add column if not exists optional_context text,
  add column if not exists status text not null default 'draft',
  add column if not exists version_history jsonb not null default '[]'::jsonb;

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

alter table public.email_drafts drop constraint if exists email_drafts_tone_check;
alter table public.email_drafts
  add constraint email_drafts_tone_check
  check (tone in (
    'professional',
    'friendly',
    'formal',
    'concise',
    'warm',
    'executive'
  ));

alter table public.email_drafts drop constraint if exists email_drafts_status_check;
alter table public.email_drafts
  add constraint email_drafts_status_check
  check (status in ('draft'));

create index if not exists idx_email_drafts_recruiter_updated
  on public.email_drafts (recruiter_id, updated_at desc);

notify pgrst, 'reload schema';
