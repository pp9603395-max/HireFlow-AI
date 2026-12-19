import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { NextFunction, Request, Response } from 'express';

export interface AuthenticatedRequest extends Request {
  userId?: string;
  userEmail?: string;
  userFullName?: string;
  accessToken?: string;
}

export const RESUME_BUCKET = 'resumes';

export function getSupabaseConfig() {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const geminiApiKey = (process.env.GEMINI_API_KEY || '').trim();

  const missingVars: string[] = [];
  if (!url) missingVars.push('SUPABASE_URL');
  if (!serviceRoleKey) missingVars.push('SUPABASE_SERVICE_ROLE_KEY');
  if (!geminiApiKey) missingVars.push('GEMINI_API_KEY');

  return {
    url,
    serviceRoleKey,
    geminiApiKey,
    supabaseConfigured: Boolean(url && serviceRoleKey),
    geminiConfigured: Boolean(geminiApiKey),
    missingVars,
  };
}

let cachedAdminClient: SupabaseClient | null = null;
let cachedKey = '';

export function getSupabaseAdmin(): SupabaseClient {
  const { url, serviceRoleKey, supabaseConfigured } = getSupabaseConfig();
  if (!supabaseConfigured) {
    throw new Error(
      'Supabase backend is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in environment variables.'
    );
  }

  const cacheSignature = `${url}::${serviceRoleKey.slice(-8)}`;
  if (!cachedAdminClient || cachedKey !== cacheSignature) {
    cachedAdminClient = createClient(url, serviceRoleKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    });
    cachedKey = cacheSignature;
  }

  return cachedAdminClient;
}

/**
 * Express middleware that verifies the caller's Supabase Auth JWT
 * and attaches the verified recruiter ID to the request.
 * Never trusts user IDs from request bodies or query parameters.
 */
export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const { supabaseConfigured } = getSupabaseConfig();
  if (!supabaseConfigured) {
    res.status(503).json({
      error: 'Supabase is not configured on the server. Please set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.',
      code: 'SUPABASE_NOT_CONFIGURED',
    });
    return;
  }

  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({
      error: 'Authentication required. Please sign in to continue.',
      code: 'UNAUTHORIZED',
    });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Missing bearer access token.', code: 'UNAUTHORIZED' });
    return;
  }

  try {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.auth.getUser(token);

    if (error || !data?.user) {
      res.status(401).json({
        error: 'Session expired or invalid. Please sign in again.',
        code: 'INVALID_TOKEN',
      });
      return;
    }

    req.userId = data.user.id;
    req.userEmail = data.user.email ? data.user.email.trim().toLowerCase() : undefined;
    req.accessToken = token;

    const metaFullName =
      (data.user.user_metadata?.full_name as string | undefined)?.trim() ||
      (data.user.user_metadata?.name as string | undefined)?.trim() ||
      (req.userEmail ? req.userEmail.split('@')[0] : 'Recruiter');

    req.userFullName = metaFullName;

    // Ensure profile row exists in case trigger ran before migration or user predates trigger
    await supabase
      .from('profiles')
      .upsert(
        {
          id: data.user.id,
          email: req.userEmail || '',
          full_name: metaFullName,
        },
        { onConflict: 'id', ignoreDuplicates: true }
      );

    next();
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Authentication verification failed';
    res.status(500).json({ error: message, code: 'AUTH_ERROR' });
  }
}

export function sanitizeStorageFileName(fileName: string): string {
  const base = fileName.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/\.{2,}/g, '.');
  return base.slice(0, 120) || 'resume.pdf';
}
