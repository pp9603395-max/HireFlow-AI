import crypto from 'node:crypto';

export const GMAIL_SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';
export const GMAIL_OAUTH_SCOPES = [GMAIL_SEND_SCOPE, 'openid', 'email'];
export const GMAIL_STATE_COOKIE_NAME = 'hireflow_gmail_oauth_nonce';

const STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_PENDING_STATES = 1000;
const OAUTH_TIMEOUT_MS = 15000;
const GMAIL_SEND_TIMEOUT_MS = 20000;

interface PendingGmailOAuthState {
  recruiterId: string;
  nonceHash: string;
  redirectUri: string;
  expiresAt: number;
}

const globalStore = globalThis as typeof globalThis & {
  __hireflowGmailOAuthStates?: Map<string, PendingGmailOAuthState>;
  __hireflowFallbackEncKey?: Buffer;
};

const pendingStates = (globalStore.__hireflowGmailOAuthStates ??= new Map());

export function getAppUrl(): string {
  const raw = (process.env['APP_URL'] || 'http://localhost:3000').trim();
  return raw.replace(/\/+$/, '');
}

export function getGmailConfig() {
  const clientId = (process.env['GOOGLE_CLIENT_ID'] || '').trim();
  const clientSecret = (process.env['GOOGLE_CLIENT_SECRET'] || '').trim();
  const explicitRedirect = (process.env['GOOGLE_REDIRECT_URI'] || '').trim();
  const appUrl = getAppUrl();
  const fallbackRedirect = `${appUrl}/api/integrations/gmail/callback`;
  const redirectUri = explicitRedirect || fallbackRedirect;

  const missingVars: string[] = [];
  if (!clientId) missingVars.push('GOOGLE_CLIENT_ID');
  if (!clientSecret) missingVars.push('GOOGLE_CLIENT_SECRET');

  const encryptionKeyConfigured = Boolean((process.env['GMAIL_TOKEN_ENCRYPTION_KEY'] || '').trim());

  let validRedirectUri = false;
  try {
    const parsed = new URL(redirectUri);
    validRedirectUri =
      (parsed.protocol === 'https:' ||
        (parsed.protocol === 'http:' &&
          (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1'))) &&
      parsed.pathname.replace(/\/+$/, '') === '/api/integrations/gmail/callback';
  } catch {
    validRedirectUri = false;
  }

  return {
    clientId,
    clientSecret,
    redirectUri,
    validRedirectUri,
    encryptionKeyConfigured,
    configured: Boolean(clientId && clientSecret && validRedirectUri),
    missingVars,
  };
}

function getEncryptionKeyBytes(): Buffer {
  const raw = (process.env['GMAIL_TOKEN_ENCRYPTION_KEY'] || '').trim();
  if (raw) {
    return crypto.createHash('sha256').update(raw, 'utf8').digest();
  }
  if (!globalStore.__hireflowFallbackEncKey) {
    globalStore.__hireflowFallbackEncKey = crypto.randomBytes(32);
  }
  return globalStore.__hireflowFallbackEncKey;
}

/**
 * Encrypts a secret string at rest using AES-256-GCM.
 * Output format: v1:<iv_b64>:<tag_b64>:<ciphertext_b64>
 */
export function encryptSecret(plaintext: string): string {
  const key = getEncryptionKeyBytes();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${authTag.toString('base64')}:${encrypted.toString('base64')}`;
}

/**
 * Decrypts a secret encrypted with encryptSecret().
 * Throws a sanitized error if tampering or wrong key is detected.
 */
export function decryptSecret(payload: string): string {
  const parts = payload.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Stored token format is invalid. Please reconnect your Gmail account.');
  }
  const key = getEncryptionKeyBytes();
  const iv = Buffer.from(parts[1], 'base64');
  const authTag = Buffer.from(parts[2], 'base64');
  const ciphertext = Buffer.from(parts[3], 'base64');
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    throw new Error('Stored Gmail authorization could not be decrypted. Please reconnect your Gmail account.');
  }
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

export function createGmailOAuthState(
  recruiterId: string,
  redirectUri: string
): { state: string; nonce: string } {
  const now = Date.now();
  for (const [k, v] of pendingStates.entries()) {
    if (v.expiresAt <= now) pendingStates.delete(k);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldest = pendingStates.keys().next().value;
    if (!oldest) break;
    pendingStates.delete(oldest);
  }
  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  pendingStates.set(state, {
    recruiterId,
    nonceHash: sha256Hex(nonce),
    redirectUri,
    expiresAt: now + STATE_TTL_MS,
  });
  return { state, nonce };
}

export function consumeGmailOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined
): { recruiterId: string; redirectUri: string } | null {
  if (!incomingState || !cookieNonce) return null;
  const entry = pendingStates.get(incomingState);
  if (!entry) return null;
  pendingStates.delete(incomingState); // Single-use CSRF protection
  if (entry.expiresAt <= Date.now()) return null;

  const expectedBuf = Buffer.from(entry.nonceHash, 'utf8');
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  if (
    expectedBuf.length !== actualBuf.length ||
    !crypto.timingSafeEqual(expectedBuf, actualBuf)
  ) {
    return null;
  }
  return { recruiterId: entry.recruiterId, redirectUri: entry.redirectUri };
}

export function buildGmailAuthorizationUrl(
  clientId: string,
  redirectUri: string,
  state: string
): string {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: GMAIL_OAUTH_SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'false',
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

export function renderGmailOAuthCallbackHtml(
  success: boolean,
  detail: { email?: string; error?: string }
): string {
  const payload = success
    ? { type: 'GMAIL_OAUTH_SUCCESS', email: detail.email || null }
    : { type: 'GMAIL_OAUTH_ERROR', error: detail.error || 'Gmail connection failed.' };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const heading = success ? 'Gmail account connected' : 'Unable to connect Gmail';
  const bodyText = success
    ? 'Your Gmail sending account is connected to HireFlow AI. This window will close automatically.'
    : (detail.error || 'Authorization was not completed. Please close this window and try again.')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>HireFlow AI — Gmail Connection</title>
    <style>
      body { font-family: Inter, system-ui, sans-serif; background: #F8FAFC; color: #0F172A; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 24px; }
      .card { background: #fff; border: 1px solid #E2E8F0; border-radius: 12px; padding: 24px 28px; max-width: 420px; width: 100%; box-shadow: 0 4px 16px rgba(15, 23, 42, 0.06); }
      h1 { font-size: 16px; margin: 0 0 8px; }
      p { font-size: 13px; color: #475569; margin: 0; line-height: 1.5; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>${heading}</h1>
      <p>${bodyText}</p>
    </div>
    <script>
      (function () {
        var msg = ${safeJson};
        try {
          if (window.opener && !window.opener.closed) {
            window.opener.postMessage(msg, window.location.origin);
            setTimeout(function () { window.close(); }, 350);
          } else {
            setTimeout(function () { window.location.href = '/communication'; }, 1200);
          }
        } catch (e) {
          // User can close window manually
        }
      })();
    </script>
  </body>
</html>`;
}

export interface GoogleTokenResponse {
  access_token: string;
  expires_in?: number;
  refresh_token?: string;
  scope?: string;
  token_type?: string;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<globalThis.Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function exchangeCodeForTokens(
  code: string,
  redirectUri: string,
  clientId: string,
  clientSecret: string
): Promise<GoogleTokenResponse> {
  const body = new URLSearchParams({
    code,
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code',
  });
  const res = await fetchWithTimeout(
    'https://oauth2.googleapis.com/token',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    },
    OAUTH_TIMEOUT_MS
  );
  const data = (await res.json().catch(() => ({}))) as GoogleTokenResponse & {
    error?: string;
    error_description?: string;
  };
  if (!res.ok || !data.access_token) {
    throw new Error(
      data.error === 'redirect_uri_mismatch'
        ? 'OAuth redirect URI mismatch. Verify GOOGLE_REDIRECT_URI matches Google Cloud Console exactly.'
        : 'Google OAuth authorization exchange failed. Please try connecting again.'
    );
  }
  return data;
}

export async function fetchGoogleUserEmail(accessToken: string): Promise<string> {
  const res = await fetchWithTimeout(
    'https://openidconnect.googleapis.com/v1/userinfo',
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    },
    OAUTH_TIMEOUT_MS
  );
  const data = (await res.json().catch(() => ({}))) as {
    email?: string;
    email_verified?: boolean;
  };
  if (!res.ok || !data.email) {
    throw new Error('Could not verify the connected Google account email address.');
  }
  return data.email.trim().toLowerCase();
}

export type GmailSendErrorCode =
  | 'AUTH_REVOKED'
  | 'AUTH_EXPIRED'
  | 'INSUFFICIENT_SCOPE'
  | 'QUOTA_EXCEEDED'
  | 'INVALID_RECIPIENT'
  | 'NETWORK_ERROR'
  | 'PROVIDER_ERROR';

export class GmailApiError extends Error {
  public readonly code: GmailSendErrorCode;
  public readonly statusCode: number;

  constructor(code: GmailSendErrorCode, message: string, statusCode = 502) {
    super(message);
    this.code = code;
    this.statusCode = statusCode;
  }
}

export async function refreshGmailAccessToken(
  refreshToken: string,
  clientId: string,
  clientSecret: string
): Promise<{ accessToken: string; expiresAt: string | null }> {
  const body = new URLSearchParams({
    refresh_token: refreshToken,
    client_id: clientId,
    client_secret: clientSecret,
    grant_type: 'refresh_token',
  });
  let res: globalThis.Response;
  try {
    res = await fetchWithTimeout(
      'https://oauth2.googleapis.com/token',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      },
      OAUTH_TIMEOUT_MS
    );
  } catch {
    throw new GmailApiError(
      'NETWORK_ERROR',
      'Unable to reach Google authorization server. Check network connectivity and retry.',
      502
    );
  }

  const data = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: number;
    error?: string;
  };

  if (!res.ok || !data.access_token) {
    if (data.error === 'invalid_grant') {
      throw new GmailApiError(
        'AUTH_REVOKED',
        'Gmail authorization has expired or was revoked. Please reconnect your Gmail account.',
        401
      );
    }
    throw new GmailApiError(
      'AUTH_EXPIRED',
      'Unable to refresh Gmail authorization. Please reconnect your Gmail account.',
      401
    );
  }

  const expiresAt =
    typeof data.expires_in === 'number'
      ? new Date(Date.now() + data.expires_in * 1000).toISOString()
      : null;

  return { accessToken: data.access_token, expiresAt };
}

export async function revokeGoogleToken(token: string): Promise<void> {
  try {
    const body = new URLSearchParams({ token });
    await fetchWithTimeout(
      'https://oauth2.googleapis.com/revoke',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      },
      8000
    );
  } catch {
    // Best-effort revocation; local token is always cleared regardless.
  }
}

function encodeHeaderUtf8(value: string): string {
  const clean = value.replace(/[\r\n]+/g, ' ').trim();
  if (/^[\x20-\x7E]*$/.test(clean)) {
    return clean;
  }
  return `=?UTF-8?B?${Buffer.from(clean, 'utf8').toString('base64')}?=`;
}

function toBase64Url(input: string): string {
  return Buffer.from(input, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

/**
 * Builds an RFC 2822 plain-text UTF-8 MIME message encoded as base64url for Gmail API.
 * Strictly strips CR/LF from headers to prevent header injection.
 */
export function buildRawGmailMessage(params: {
  from: string;
  to: string;
  subject: string;
  body: string;
}): string {
  if (/[\r\n]/.test(params.from) || /[\r\n]/.test(params.to)) {
    throw new GmailApiError('INVALID_RECIPIENT', 'Invalid email address format.', 400);
  }
  const encodedBody = Buffer.from(params.body, 'utf8')
    .toString('base64')
    .replace(/(.{76})/g, '$1\r\n');

  const lines = [
    `From: ${params.from}`,
    `To: ${params.to}`,
    `Subject: ${encodeHeaderUtf8(params.subject)}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    encodedBody,
  ];
  return toBase64Url(lines.join('\r\n'));
}

export async function sendGmailMessage(params: {
  accessToken: string;
  from: string;
  to: string;
  subject: string;
  body: string;
}): Promise<{ id: string; threadId?: string }> {
  const raw = buildRawGmailMessage({
    from: params.from,
    to: params.to,
    subject: params.subject,
    body: params.body,
  });

  let res: globalThis.Response;
  try {
    res = await fetchWithTimeout(
      'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${params.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ raw }),
      },
      GMAIL_SEND_TIMEOUT_MS
    );
  } catch {
    throw new GmailApiError(
      'NETWORK_ERROR',
      'Network timeout while sending through Gmail API. Check Sent Emails before retrying to avoid duplicates.',
      500
    );
  }

  const data = (await res.json().catch(() => ({}))) as {
    id?: string;
    threadId?: string;
    error?: { code?: number; status?: string; message?: string };
  };

  if (res.ok && data.id) {
    return { id: data.id, threadId: data.threadId };
  }

  const reason = (data.error?.status || '').toUpperCase();
  if (res.status === 401) {
    throw new GmailApiError(
      'AUTH_EXPIRED',
      'Gmail authorization expired. Please reconnect your Gmail account.',
      401
    );
  }
  if (res.status === 403) {
    if (reason.includes('RESOURCE_EXHAUSTED') || /quota|rate/i.test(data.error?.message || '')) {
      throw new GmailApiError(
        'QUOTA_EXCEEDED',
        'Gmail API sending quota limit reached. Please wait and try again later.',
        429
      );
    }
    throw new GmailApiError(
      'INSUFFICIENT_SCOPE',
      'Gmail sending permission is missing or was revoked. Please reconnect your Gmail account.',
      403
    );
  }
  if (res.status === 429) {
    throw new GmailApiError(
      'QUOTA_EXCEEDED',
      'Gmail API rate limit reached. Please wait a moment and try again.',
      429
    );
  }
  if (res.status === 400) {
    throw new GmailApiError(
      'INVALID_RECIPIENT',
      'Gmail rejected the email format or recipient address. Verify the recipient email and retry.',
      400
    );
  }
  throw new GmailApiError(
    'PROVIDER_ERROR',
    'Gmail API could not accept the message right now. Please try again shortly.',
    500
  );
}
