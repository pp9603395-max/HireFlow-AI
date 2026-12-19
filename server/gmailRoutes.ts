import type { Express, Response } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { logAuditEvent, formatDbErrorMessage } from './audit.js';
import {
  GMAIL_SEND_SCOPE,
  GMAIL_STATE_COOKIE_NAME,
  GmailApiError,
  buildGmailAuthorizationUrl,
  consumeGmailOAuthState,
  createGmailOAuthState,
  decryptSecret,
  encryptSecret,
  exchangeCodeForTokens,
  fetchGoogleUserEmail,
  getGmailConfig,
  parseCookies,
  refreshGmailAccessToken,
  renderGmailOAuthCallbackHtml,
  revokeGoogleToken,
  sendGmailMessage,
} from './gmail.js';
import {
  getSupabaseAdmin,
  requireAuth,
  type AuthenticatedRequest,
} from './supabase.js';

const uuidSchema = z.string().uuid();
const safeEmailSchema = z
  .string()
  .trim()
  .min(5)
  .max(254)
  .email()
  .refine((v) => !/[\r\n]/.test(v), 'Invalid email address.');

const emailSendLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => {
    const userId = (req as AuthenticatedRequest).userId;
    if (userId) return userId;
    return req.ip ? ipKeyGenerator(req.ip) : 'anonymous';
  },
  message: {
    error: 'Email sending rate limit reached (10 per minute). Please wait a moment and try again.',
  },
});

function isMissingTableError(msg: string | undefined): boolean {
  return Boolean(msg && /relation .* does not exist|schema cache|PGRST205/i.test(msg));
}

function buildNonceCookie(value: string, maxAgeSeconds: number, isSecure: boolean): string {
  const attrs = [
    `${GMAIL_STATE_COOKIE_NAME}=${encodeURIComponent(value)}`,
    'Path=/api/integrations/gmail/callback',
    `Max-Age=${maxAgeSeconds}`,
    'HttpOnly',
    isSecure ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (isSecure) attrs.push('Secure');
  return attrs.join('; ');
}

export function registerGmailRoutes(app: Express): void {
  // ============================================================
  // 1. GMAIL INTEGRATION STATUS (NEVER EXPOSES TOKENS/SECRETS)
  // ============================================================
  app.get(
    '/api/integrations/gmail/status',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const cfg = getGmailConfig();
      try {
        const supabase = getSupabaseAdmin();
        const { data, error } = await supabase
          .from('recruiter_email_integrations')
          .select(
            'id, provider, connected_email, connection_status, token_expires_at, last_error, updated_at'
          )
          .eq('recruiter_id', req.userId!)
          .eq('provider', 'gmail')
          .maybeSingle();

        if (error) {
          if (isMissingTableError(error.message)) {
            res.json({
              configured: cfg.configured,
              missingVars: cfg.missingVars,
              redirectUri: cfg.redirectUri,
              encryptionKeyConfigured: cfg.encryptionKeyConfigured,
              connected: false,
              provider: 'gmail',
              connected_email: null,
              connection_status: 'disconnected',
              token_expires_at: null,
              last_error: null,
              updated_at: null,
              migrationRequired: true,
            });
            return;
          }
          res.status(500).json({ error: formatDbErrorMessage(error) });
          return;
        }

        const connected = Boolean(
          data && data.connection_status === 'connected' && data.connected_email
        );

        res.json({
          configured: cfg.configured,
          missingVars: cfg.missingVars,
          redirectUri: cfg.redirectUri,
          encryptionKeyConfigured: cfg.encryptionKeyConfigured,
          connected,
          provider: 'gmail',
          connected_email: data?.connected_email || null,
          connection_status: data?.connection_status || 'disconnected',
          token_expires_at: data?.token_expires_at || null,
          last_error: data?.last_error || null,
          updated_at: data?.updated_at || null,
          migrationRequired: false,
        });
      } catch (err) {
        res.status(500).json({ error: formatDbErrorMessage(err) });
      }
    }
  );

  // ============================================================
  // 2. INITIATE GMAIL OAUTH 2.0 FLOW (RETURNS GOOGLE AUTH URL)
  // ============================================================
  app.get(
    '/api/integrations/gmail/connect',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const cfg = getGmailConfig();
      if (!cfg.configured) {
        res.status(503).json({
          error: cfg.validRedirectUri
            ? `Gmail OAuth is not configured on the server. Missing: ${cfg.missingVars.join(', ')}.`
            : 'GOOGLE_REDIRECT_URI must point to /api/integrations/gmail/callback on HTTPS (or localhost in development).',
          code: 'GMAIL_OAUTH_NOT_CONFIGURED',
          missingVars: cfg.missingVars,
          redirectUri: cfg.redirectUri,
        });
        return;
      }

      const { state, nonce } = createGmailOAuthState(req.userId!, cfg.redirectUri);
      const isSecure = cfg.redirectUri.startsWith('https://');
      res.setHeader('Set-Cookie', buildNonceCookie(nonce, 600, isSecure));

      const url = buildGmailAuthorizationUrl(cfg.clientId, cfg.redirectUri, state);
      res.json({ url, redirectUri: cfg.redirectUri });
    }
  );

  // ============================================================
  // 3. GMAIL OAUTH 2.0 CALLBACK (REGISTER WITH & WITHOUT TRAILING SLASH)
  // ============================================================
  const handleCallback = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const cfg = getGmailConfig();
    const isSecure = cfg.redirectUri.startsWith('https://');
    res.setHeader('Set-Cookie', buildNonceCookie('', 0, isSecure));

    const oauthError = typeof req.query.error === 'string' ? req.query.error : null;
    if (oauthError) {
      res
        .status(400)
        .type('html')
        .send(
          renderGmailOAuthCallbackHtml(false, {
            error:
              oauthError === 'access_denied'
                ? 'Google permission was declined. No Gmail account was connected.'
                : 'Google authorization did not complete. Please try again.',
          })
        );
      return;
    }

    const code = typeof req.query.code === 'string' ? req.query.code.trim() : '';
    const incomingState = typeof req.query.state === 'string' ? req.query.state.trim() : '';
    const cookies = parseCookies(req.headers.cookie);
    const cookieNonce = cookies[GMAIL_STATE_COOKIE_NAME];

    const stateData = consumeGmailOAuthState(incomingState, cookieNonce);
    if (!stateData || !code) {
      res
        .status(400)
        .type('html')
        .send(
          renderGmailOAuthCallbackHtml(false, {
            error:
              'Invalid or expired authorization session. Please close this window and click Connect Gmail Account again.',
          })
        );
      return;
    }

    if (!cfg.configured) {
      res
        .status(500)
        .type('html')
        .send(
          renderGmailOAuthCallbackHtml(false, {
            error: 'Server Gmail OAuth credentials are missing or invalid.',
          })
        );
      return;
    }

    try {
      const tokens = await exchangeCodeForTokens(
        code,
        stateData.redirectUri,
        cfg.clientId,
        cfg.clientSecret
      );

      const grantedScopes = (tokens.scope || '').split(/\s+/).filter(Boolean);
      if (!grantedScopes.includes(GMAIL_SEND_SCOPE)) {
        res
          .status(400)
          .type('html')
          .send(
            renderGmailOAuthCallbackHtml(false, {
              error:
                'Gmail sending permission was not granted. Please reconnect and allow sending email.',
            })
          );
        return;
      }

      const email = await fetchGoogleUserEmail(tokens.access_token);
      const supabase = getSupabaseAdmin();

      // Fetch any existing row to preserve refresh token only if Google omitted it on reconnect for the same email
      const { data: existing } = await supabase
        .from('recruiter_email_integrations')
        .select('connected_email, encrypted_refresh_token')
        .eq('recruiter_id', stateData.recruiterId)
        .eq('provider', 'gmail')
        .maybeSingle();

      let encryptedRefreshToken: string | null = null;
      if (tokens.refresh_token) {
        encryptedRefreshToken = encryptSecret(tokens.refresh_token);
      } else if (existing?.connected_email === email && existing?.encrypted_refresh_token) {
        encryptedRefreshToken = existing.encrypted_refresh_token;
      }

      if (!encryptedRefreshToken) {
        res
          .status(400)
          .type('html')
          .send(
            renderGmailOAuthCallbackHtml(false, {
              error:
                'Google did not return offline sending authorization. Remove HireFlow AI from your Google Account permissions and reconnect.',
            })
          );
        return;
      }

      const tokenExpiresAt =
        typeof tokens.expires_in === 'number'
          ? new Date(Date.now() + tokens.expires_in * 1000).toISOString()
          : null;

      const { error: upsertErr } = await supabase
        .from('recruiter_email_integrations')
        .upsert(
          {
            recruiter_id: stateData.recruiterId,
            provider: 'gmail',
            connected_email: email,
            encrypted_refresh_token: encryptedRefreshToken,
            token_expires_at: tokenExpiresAt,
            granted_scopes: grantedScopes.length > 0 ? grantedScopes : [GMAIL_SEND_SCOPE],
            connection_status: 'connected',
            last_error: null,
          },
          { onConflict: 'recruiter_id,provider' }
        );

      if (upsertErr) {
        if (isMissingTableError(upsertErr.message)) {
          res
            .status(500)
            .type('html')
            .send(
              renderGmailOAuthCallbackHtml(false, {
                error:
                  'Database table recruiter_email_integrations is missing. Run migration 0005_gmail_direct_send.sql in Supabase first.',
              })
            );
          return;
        }
        throw new Error('Failed to store Gmail integration record.');
      }

      void logAuditEvent(supabase, {
        recruiterId: stateData.recruiterId,
        action: 'gmail_connected',
        entityType: 'email_integration',
        entityName: 'gmail',
        details: { connected_email: email, status: 'connected' },
      });

      res.status(200).type('html').send(renderGmailOAuthCallbackHtml(true, { email }));
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Unable to complete Gmail connection.';
      const supabase = getSupabaseAdmin();
      void logAuditEvent(supabase, {
        recruiterId: stateData.recruiterId,
        action: 'gmail_auth_error',
        entityType: 'email_integration',
        entityName: 'gmail',
        details: { status: 'failed' },
      });
      res.status(400).type('html').send(renderGmailOAuthCallbackHtml(false, { error: msg }));
    }
  };

  app.get('/api/integrations/gmail/callback', handleCallback);
  app.get('/api/integrations/gmail/callback/', handleCallback);

  // ============================================================
  // 4. DISCONNECT GMAIL ACCOUNT (REVOKES & CLEARS TOKEN)
  // ============================================================
  app.post(
    '/api/integrations/gmail/disconnect',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const supabase = getSupabaseAdmin();
        const { data: existing, error: fetchErr } = await supabase
          .from('recruiter_email_integrations')
          .select('id, connected_email, encrypted_refresh_token')
          .eq('recruiter_id', req.userId!)
          .eq('provider', 'gmail')
          .maybeSingle();

        if (fetchErr) {
          if (isMissingTableError(fetchErr.message)) {
            res.json({ disconnected: true, migrationRequired: true });
            return;
          }
          res.status(500).json({ error: formatDbErrorMessage(fetchErr) });
          return;
        }

        if (existing?.encrypted_refresh_token) {
          try {
            const token = decryptSecret(existing.encrypted_refresh_token);
            await revokeGoogleToken(token);
          } catch {
            // Still clear locally even if decryption or remote revoke fails
          }
        }

        if (existing) {
          const { error: updErr } = await supabase
            .from('recruiter_email_integrations')
            .update({
              encrypted_refresh_token: null,
              token_expires_at: null,
              connection_status: 'disconnected',
              last_error: null,
            })
            .eq('id', existing.id)
            .eq('recruiter_id', req.userId!);

          if (updErr) {
            res.status(500).json({ error: formatDbErrorMessage(updErr) });
            return;
          }
        }

        void logAuditEvent(supabase, {
          recruiterId: req.userId!,
          action: 'gmail_disconnected',
          entityType: 'email_integration',
          entityName: 'gmail',
          details: {
            previous_email: existing?.connected_email || null,
            status: 'disconnected',
          },
        });

        res.json({ disconnected: true });
      } catch (err) {
        res.status(500).json({ error: formatDbErrorMessage(err) });
      }
    }
  );

  // ============================================================
  // 5. SEND SAVED EMAIL DRAFT DIRECTLY VIA CONNECTED GMAIL
  // ============================================================
  app.post(
    '/api/email-drafts/:id/send',
    requireAuth,
    emailSendLimiter,
    async (req: AuthenticatedRequest, res: Response) => {
      if (!uuidSchema.safeParse(req.params.id).success) {
        res.status(400).json({ error: 'Invalid email draft ID.' });
        return;
      }

      const bodySchema = z.object({
        confirmed: z.literal(true),
        recipientEmail: safeEmailSchema,
        idempotencyKey: z.string().trim().min(8).max(120),
        retry: z.boolean().optional().default(false),
      });
      const parsed = bodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error:
            'Explicit confirmation, a valid recipient email address, and an idempotency key are required.',
        });
        return;
      }

      const cfg = getGmailConfig();
      if (!cfg.configured) {
        res.status(503).json({
          error: 'Gmail OAuth is not configured on the server. Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and GOOGLE_REDIRECT_URI.',
          code: 'GMAIL_OAUTH_NOT_CONFIGURED',
        });
        return;
      }

      const supabase = getSupabaseAdmin();
      const draftId = req.params.id;
      const recipientEmail = parsed.data.recipientEmail.toLowerCase();

      try {
        // 1. Verify draft ownership strictly
        const { data: draft, error: draftErr } = await supabase
          .from('email_drafts')
          .select('id, recruiter_id, candidate_id, job_id, draft_type, subject, body')
          .eq('id', draftId)
          .eq('recruiter_id', req.userId!)
          .maybeSingle();

        if (draftErr) {
          res.status(500).json({ error: formatDbErrorMessage(draftErr) });
          return;
        }
        if (!draft) {
          res.status(404).json({ error: 'Email draft not found.' });
          return;
        }

        if (!draft.subject?.trim() || !draft.body?.trim()) {
          res.status(400).json({ error: 'Email subject and body cannot be empty.' });
          return;
        }
        if (/[\r\n]/.test(draft.subject)) {
          res.status(400).json({ error: 'Email subject contains invalid line breaks.' });
          return;
        }

        // 2. Verify candidate ownership strictly
        const { data: candidate } = await supabase
          .from('candidates')
          .select('id, name, email, job_id')
          .eq('id', draft.candidate_id)
          .eq('recruiter_id', req.userId!)
          .maybeSingle();

        if (!candidate) {
          res.status(404).json({ error: 'Associated candidate not found.' });
          return;
        }

        // 3. Verify connected Gmail integration belonging STRICTLY to req.userId
        const { data: integration, error: intErr } = await supabase
          .from('recruiter_email_integrations')
          .select(
            'id, connected_email, encrypted_refresh_token, connection_status'
          )
          .eq('recruiter_id', req.userId!)
          .eq('provider', 'gmail')
          .maybeSingle();

        if (intErr) {
          if (isMissingTableError(intErr.message)) {
            res.status(503).json({
              error: 'Run supabase/migrations/0005_gmail_direct_send.sql before sending emails.',
              code: 'MIGRATION_REQUIRED',
            });
            return;
          }
          res.status(500).json({ error: formatDbErrorMessage(intErr) });
          return;
        }

        if (
          !integration ||
          integration.connection_status !== 'connected' ||
          !integration.connected_email ||
          !integration.encrypted_refresh_token
        ) {
          res.status(409).json({
            error:
              'No active Gmail account is connected for your profile. Connect your Gmail account before sending.',
            code: 'GMAIL_NOT_CONNECTED',
          });
          return;
        }

        const senderEmail = integration.connected_email;

        // 4. Duplicate send protection via idempotency key & recent identical send check
        const { data: existingKeyLog } = await supabase
          .from('email_send_logs')
          .select('*')
          .eq('recruiter_id', req.userId!)
          .eq('idempotency_key', parsed.data.idempotencyKey)
          .maybeSingle();

        if (existingKeyLog) {
          if (existingKeyLog.send_status === 'sent' || existingKeyLog.send_status === 'sending') {
            res.status(409).json({
              error:
                existingKeyLog.send_status === 'sent'
                  ? 'This email was already sent and accepted by Gmail.'
                  : 'This email is currently being sent. Please wait.',
              code: 'DUPLICATE_SEND',
              log: existingKeyLog,
            });
            return;
          }
        }

        if (!parsed.data.retry) {
          const twoMinutesAgo = new Date(Date.now() - 2 * 60 * 1000).toISOString();
          const { data: recentSend } = await supabase
            .from('email_send_logs')
            .select('id, send_status, sent_at')
            .eq('recruiter_id', req.userId!)
            .eq('email_draft_id', draft.id)
            .eq('recipient_email', recipientEmail)
            .in('send_status', ['sending', 'sent'])
            .gte('created_at', twoMinutesAgo)
            .limit(1)
            .maybeSingle();

          if (recentSend) {
            res.status(409).json({
              error:
                recentSend.send_status === 'sent'
                  ? 'This draft was already sent to this recipient in the last 2 minutes. Refresh Sent Emails to confirm.'
                  : 'This draft is already being sent to this recipient.',
              code: 'DUPLICATE_SEND',
            });
            return;
          }
        }

        // 5. Create send log entry with status 'sending' before calling Gmail
        const { data: sendLog, error: logErr } = await supabase
          .from('email_send_logs')
          .insert({
            recruiter_id: req.userId!,
            candidate_id: candidate.id,
            job_id: draft.job_id || candidate.job_id || null,
            email_draft_id: draft.id,
            draft_type: draft.draft_type || null,
            recipient_email: recipientEmail,
            sender_email: senderEmail,
            subject: draft.subject.trim(),
            body_snapshot: draft.body,
            provider: 'gmail',
            idempotency_key: parsed.data.idempotencyKey,
            send_status: 'sending',
          })
          .select('*')
          .single();

        if (logErr || !sendLog) {
          res.status(500).json({ error: formatDbErrorMessage(logErr) });
          return;
        }

        void logAuditEvent(supabase, {
          recruiterId: req.userId!,
          action: 'email_send_initiated',
          entityType: 'email_send_log',
          entityId: sendLog.id,
          entityName: candidate.name,
          details: {
            draft_id: draft.id,
            candidate_id: candidate.id,
            recipient_email: recipientEmail,
            sender_email: senderEmail,
            status: 'sending',
          },
        });

        // 6. Decrypt refresh token, refresh short-lived access token, and call Gmail API
        try {
          const refreshToken = decryptSecret(integration.encrypted_refresh_token);
          const refreshed = await refreshGmailAccessToken(
            refreshToken,
            cfg.clientId,
            cfg.clientSecret
          );

          const gmailResult = await sendGmailMessage({
            accessToken: refreshed.accessToken,
            from: senderEmail,
            to: recipientEmail,
            subject: draft.subject.trim(),
            body: draft.body,
          });

          const sentAt = new Date().toISOString();
          const { data: updatedLog } = await supabase
            .from('email_send_logs')
            .update({
              send_status: 'sent',
              provider_message_id: gmailResult.id,
              error_message: null,
              sent_at: sentAt,
            })
            .eq('id', sendLog.id)
            .eq('recruiter_id', req.userId!)
            .select('*')
            .single();

          if (refreshed.expiresAt) {
            await supabase
              .from('recruiter_email_integrations')
              .update({
                token_expires_at: refreshed.expiresAt,
                connection_status: 'connected',
                last_error: null,
              })
              .eq('id', integration.id)
              .eq('recruiter_id', req.userId!);
          }

          void logAuditEvent(supabase, {
            recruiterId: req.userId!,
            action: 'email_send_accepted',
            entityType: 'email_send_log',
            entityId: sendLog.id,
            entityName: candidate.name,
            details: {
              draft_id: draft.id,
              candidate_id: candidate.id,
              provider_message_id: gmailResult.id,
              status: 'sent',
            },
          });

          res.json({
            status: 'sent',
            log: {
              ...(updatedLog || sendLog),
              send_status: 'sent',
              provider_message_id: gmailResult.id,
              sent_at: sentAt,
              candidate_name: candidate.name,
            },
            provider_message_id: gmailResult.id,
            notice:
              'Accepted by Gmail for delivery. Note: Gmail acceptance does not guarantee arrival in the recipient inbox.',
          });
        } catch (sendErr) {
          const isGmailErr = sendErr instanceof GmailApiError;
          const sanitizedMsg = isGmailErr
            ? sendErr.message
            : 'Failed to send email through Gmail. Please try again.';
          const httpStatus = isGmailErr ? sendErr.statusCode : 500;
          const isAuthFailure =
            isGmailErr &&
            (sendErr.code === 'AUTH_REVOKED' ||
              sendErr.code === 'AUTH_EXPIRED' ||
              sendErr.code === 'INSUFFICIENT_SCOPE');

          const { data: failedLog } = await supabase
            .from('email_send_logs')
            .update({
              send_status: 'failed',
              error_message: sanitizedMsg,
            })
            .eq('id', sendLog.id)
            .eq('recruiter_id', req.userId!)
            .select('*')
            .single();

          if (isAuthFailure) {
            const nextStatus =
              sendErr.code === 'AUTH_EXPIRED' ? 'expired' : 'revoked';
            await supabase
              .from('recruiter_email_integrations')
              .update({
                connection_status: nextStatus,
                last_error: sanitizedMsg,
              })
              .eq('id', integration.id)
              .eq('recruiter_id', req.userId!);
          }

          void logAuditEvent(supabase, {
            recruiterId: req.userId!,
            action: isAuthFailure ? 'gmail_auth_error' : 'email_send_failed',
            entityType: 'email_send_log',
            entityId: sendLog.id,
            entityName: candidate.name,
            details: {
              draft_id: draft.id,
              candidate_id: candidate.id,
              error_code: isGmailErr ? sendErr.code : 'UNKNOWN',
              status: 'failed',
            },
          });

          res.status(httpStatus).json({
            error: sanitizedMsg,
            code: isAuthFailure ? 'GMAIL_REAUTH_REQUIRED' : isGmailErr ? sendErr.code : 'SEND_FAILED',
            log: failedLog || { ...sendLog, send_status: 'failed', error_message: sanitizedMsg },
          });
        }
      } catch (err) {
        res.status(500).json({ error: formatDbErrorMessage(err) });
      }
    }
  );

  // ============================================================
  // 6. SENT EMAILS / DELIVERY LOG HISTORY
  // ============================================================
  app.get(
    '/api/email-send-logs',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const supabase = getSupabaseAdmin();
        const { data: rows, error } = await supabase
          .from('email_send_logs')
          .select(
            'id, recruiter_id, candidate_id, job_id, email_draft_id, draft_type, recipient_email, sender_email, subject, body_snapshot, provider, provider_message_id, send_status, error_message, sent_at, created_at'
          )
          .eq('recruiter_id', req.userId!)
          .order('created_at', { ascending: false })
          .limit(200);

        if (error) {
          if (isMissingTableError(error.message)) {
            res.json({ logs: [], migrationRequired: true });
            return;
          }
          res.status(500).json({ error: formatDbErrorMessage(error) });
          return;
        }

        const candIds = [...new Set((rows || []).map((r) => r.candidate_id).filter(Boolean))] as string[];
        const jobIds = [...new Set((rows || []).map((r) => r.job_id).filter(Boolean))] as string[];

        const [candsRes, jobsRes] = await Promise.all([
          candIds.length
            ? supabase.from('candidates').select('id, name').in('id', candIds).eq('recruiter_id', req.userId!)
            : Promise.resolve({ data: [] as Array<{ id: string; name: string }> }),
          jobIds.length
            ? supabase.from('jobs').select('id, title').in('id', jobIds).eq('recruiter_id', req.userId!)
            : Promise.resolve({ data: [] as Array<{ id: string; title: string }> }),
        ]);

        const candMap = new Map((candsRes.data || []).map((c) => [c.id, c.name]));
        const jobMap = new Map((jobsRes.data || []).map((j) => [j.id, j.title]));

        res.json({
          logs: (rows || []).map((r) => ({
            ...r,
            candidate_name: r.candidate_id ? candMap.get(r.candidate_id) || 'Candidate' : 'Deleted Candidate',
            job_title: r.job_id ? jobMap.get(r.job_id) || 'Job Opening' : null,
          })),
          migrationRequired: false,
        });
      } catch (err) {
        res.status(500).json({ error: formatDbErrorMessage(err) });
      }
    }
  );
}
