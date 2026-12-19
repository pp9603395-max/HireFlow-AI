import type { SupabaseClient } from '@supabase/supabase-js';
import type { NotificationType } from '../src/types/index.js';

export interface AuditLogInput {
  recruiterId: string;
  action: string;
  entityType: string;
  entityId?: string | null;
  entityName?: string | null;
  details?: Record<string, unknown>;
}

export async function logAuditEvent(supabase: SupabaseClient, input: AuditLogInput): Promise<void> {
  try {
    await supabase.from('audit_logs').insert({
      recruiter_id: input.recruiterId,
      action: input.action,
      entity_type: input.entityType,
      entity_id: input.entityId || null,
      entity_name: input.entityName || null,
      details: input.details || {},
    });
  } catch {
    // Non-fatal if migration 0003 has not been executed yet
  }
}

export interface NotificationInput {
  recruiterId: string;
  type: NotificationType;
  title: string;
  message: string;
  entityType?: string | null;
  entityId?: string | null;
}

export async function createNotification(supabase: SupabaseClient, input: NotificationInput): Promise<void> {
  try {
    await supabase.from('notifications').insert({
      recruiter_id: input.recruiterId,
      type: input.type,
      title: input.title,
      message: input.message,
      entity_type: input.entityType || null,
      entity_id: input.entityId || null,
      is_read: false,
    });
  } catch {
    // Non-fatal if migration 0003 has not been executed yet
  }
}

export function isSchemaCacheError(err: unknown): boolean {
  const msg =
    typeof err === 'string'
      ? err
      : err && typeof err === 'object' && 'message' in err
      ? String((err as { message?: unknown }).message)
      : '';
  return /schema cache|does not exist|PGRST205|42P01|42703/i.test(msg);
}

export function formatDbErrorMessage(err: unknown, fallback = 'Database operation failed.'): string {
  const raw =
    typeof err === 'string'
      ? err
      : err && typeof err === 'object' && 'message' in err
      ? String((err as { message?: unknown }).message)
      : fallback;

  if (/Could not find the table|PGRST205|does not exist/i.test(raw)) {
    return `${raw} — Run the Supabase SQL migrations (0001, 0002, 0003, and 0004) and execute "NOTIFY pgrst, 'reload schema';" in the Supabase SQL Editor.`;
  }
  return raw || fallback;
}
