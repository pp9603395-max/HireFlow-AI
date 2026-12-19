import { matchPath } from 'react-router-dom';

/**
 * Single source of truth for all valid authenticated workspace routes.
 * Unauthenticated requests to these paths redirect to /auth with state.from;
 * unknown paths render the dedicated 404 page without exposing private UI.
 */
export const PROTECTED_ROUTE_PATHS = [
  '/',
  '/dashboard',
  '/jobs',
  '/screener',
  '/candidates',
  '/comparison',
  '/shortlist',
  '/interviews',
  '/job-post',
  '/platforms',
  '/interview-assistant',
  '/communication',
  '/analytics',
  '/settings',
] as const;

export interface AuthRedirectState {
  from?: {
    pathname?: unknown;
    search?: unknown;
    hash?: unknown;
  };
}

export function isProtectedRoutePath(pathname: string): boolean {
  return PROTECTED_ROUTE_PATHS.some(
    (pattern) => matchPath({ path: pattern, end: true }, pathname) !== null
  );
}

export const OAUTH_RETURN_STORAGE_KEY = 'hireflow_oauth_return_to';

/**
 * Validates any candidate relative return path so redirects stay strictly on
 * allowed internal workspace routes and never create open redirects or /auth loops.
 */
export function validateSafeReturnPath(rawPath: string | null | undefined): string {
  if (!rawPath || typeof rawPath !== 'string') {
    return '/';
  }

  const trimmed = rawPath.trim();
  if (
    !trimmed.startsWith('/') ||
    trimmed.startsWith('//') ||
    trimmed.includes('\\') ||
    /[\u0000-\u001f\u007f]/.test(trimmed)
  ) {
    return '/';
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed, 'https://hireflow.local');
  } catch {
    return '/';
  }

  if (parsed.origin !== 'https://hireflow.local') {
    return '/';
  }

  const pathname = parsed.pathname;
  if (
    pathname === '/auth' ||
    pathname.startsWith('/auth/') ||
    pathname === '/callback' ||
    pathname.startsWith('/callback/')
  ) {
    return '/';
  }

  if (!isProtectedRoutePath(pathname)) {
    return '/';
  }

  return `${pathname}${parsed.search}${parsed.hash}`;
}

/**
 * Validates the saved destination from ProtectedRoute so login always returns
 * to a safe internal app path and never loops back to /auth.
 */
export function getSafeReturnPath(state: unknown): string {
  const from = (state as AuthRedirectState | null | undefined)?.from;
  if (!from || typeof from !== 'object' || typeof from.pathname !== 'string') {
    return '/';
  }

  const pathname = from.pathname.trim();
  const search =
    typeof from.search === 'string' &&
    from.search.startsWith('?') &&
    !/[\u0000-\u001f\u007f]/.test(from.search)
      ? from.search
      : '';
  const hash =
    typeof from.hash === 'string' &&
    from.hash.startsWith('#') &&
    !/[\u0000-\u001f\u007f]/.test(from.hash)
      ? from.hash
      : '';

  return validateSafeReturnPath(`${pathname}${search}${hash}`);
}

export function saveOAuthReturnPath(path: string): void {
  const safePath = validateSafeReturnPath(path);
  try {
    sessionStorage.setItem(OAUTH_RETURN_STORAGE_KEY, safePath);
  } catch {
    // Ignore storage errors (e.g., restricted browsing contexts)
  }
}

export function peekOAuthReturnPath(): string | null {
  try {
    const stored = sessionStorage.getItem(OAUTH_RETURN_STORAGE_KEY);
    if (!stored) return null;
    return validateSafeReturnPath(stored);
  } catch {
    return null;
  }
}

export function consumeOAuthReturnPath(): string | null {
  try {
    const stored = sessionStorage.getItem(OAUTH_RETURN_STORAGE_KEY);
    if (!stored) return null;
    sessionStorage.removeItem(OAUTH_RETURN_STORAGE_KEY);
    return validateSafeReturnPath(stored);
  } catch {
    return null;
  }
}

export function clearOAuthReturnPath(): void {
  try {
    sessionStorage.removeItem(OAUTH_RETURN_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}
