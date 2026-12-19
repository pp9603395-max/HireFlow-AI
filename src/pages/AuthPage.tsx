import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  ShieldCheck,
} from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { PasswordStrengthMeter } from '../components/PasswordStrengthMeter';
import { useAuth } from '../contexts/AuthContext';
import {
  clearOAuthReturnPath,
  consumeOAuthReturnPath,
  getSafeReturnPath,
  validateSafeReturnPath,
} from '../lib/routing';
import { isSupabaseBrowserConfigured } from '../lib/supabase';
import { checkPasswordStrength, validateEmail } from '../lib/validation';

type AuthMode = 'signin' | 'signup' | 'reset' | 'recovery';

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_SECONDS = 30;

function GoogleIcon({ className = 'h-4.5 w-4.5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
      />
    </svg>
  );
}

function formatOAuthCallbackError(errorCode: string, errorDescription: string): string {
  const combined = `${errorCode} ${errorDescription}`.toLowerCase();
  if (errorCode.toLowerCase() === 'access_denied' || combined.includes('cancel') || combined.includes('denied')) {
    return 'Google sign-in was cancelled. You can try again or sign in with your email and password.';
  }
  if (combined.includes('provider is not enabled') || combined.includes('unsupported provider')) {
    return 'Google Sign-In is not enabled in Supabase Auth yet. Enable the Google provider in your Supabase project or sign in with email and password.';
  }
  if (
    combined.includes('expired') ||
    combined.includes('flow state') ||
    combined.includes('code verifier') ||
    combined.includes('pkce') ||
    combined.includes('invalid')
  ) {
    return 'Your sign-in session expired or could not be verified. Please try continuing with Google again.';
  }
  const clean = errorDescription.replace(/[<>]/g, '').trim();
  return clean || 'Google sign-in could not be completed. Please try again.';
}

export function AuthPage() {
  const {
    user,
    loading,
    authError,
    clearAuthError,
    isPasswordRecovery,
    clearPasswordRecovery,
    signIn,
    signInWithGoogle,
    signUp,
    resetPassword,
    updatePassword,
    resendVerificationEmail,
    configStatus,
  } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const returnTo = getSafeReturnPath(location.state);

  const [mode, setMode] = useState<AuthMode>(isPasswordRecovery ? 'recovery' : 'signin');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [pendingVerifyEmail, setPendingVerifyEmail] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const [failedAttempts, setFailedAttempts] = useState(0);
  const [cooldownUntil, setCooldownUntil] = useState<number | null>(null);
  const [cooldownRemaining, setCooldownRemaining] = useState(0);

  const supabaseReady = isSupabaseBrowserConfigured && (configStatus?.supabaseConfigured ?? true);

  useEffect(() => {
    if (isPasswordRecovery) {
      setMode('recovery');
      setInfo('Enter a strong new password to complete your account recovery.');
      setError(null);
    }
  }, [isPasswordRecovery]);

  // Parse Supabase OAuth callback errors (cancelled consent, disabled provider, expired flow)
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const inspectCallbackError = () => {
      const searchParams = new URLSearchParams(window.location.search);
      const hashRaw = window.location.hash.startsWith('#')
        ? window.location.hash.slice(1)
        : window.location.hash;
      const hashParams = new URLSearchParams(hashRaw);

      const errCode = searchParams.get('error') || hashParams.get('error') || '';
      const errDesc =
        searchParams.get('error_description') ||
        hashParams.get('error_description') ||
        '';

      if (errCode || errDesc) {
        clearOAuthReturnPath();
        setError(formatOAuthCallbackError(errCode, errDesc));
        setGoogleLoading(false);

        // Remove error query/hash parameters and normalize callback paths to /auth
        const basePath =
          window.location.pathname === '/auth/callback' ||
          window.location.pathname === '/callback'
            ? '/auth'
            : window.location.pathname;
        const cleanUrl = `${basePath}${
          searchParams.get('type') === 'recovery' ? '?type=recovery' : ''
        }`;
        window.history.replaceState(window.history.state, document.title, cleanUrl);
      }
    };

    inspectCallbackError();
    window.addEventListener('hashchange', inspectCallbackError);
    return () => window.removeEventListener('hashchange', inspectCallbackError);
  }, [location.pathname, location.search, location.hash]);

  useEffect(() => {
    if (authError) {
      clearOAuthReturnPath();
      setError(formatOAuthCallbackError('', authError));
      setGoogleLoading(false);
      clearAuthError();
    }
  }, [authError, clearAuthError]);

  // Redirect already signed-in users away from auth page unless updating recovery password
  useEffect(() => {
    if (!loading && user && !isPasswordRecovery && mode !== 'recovery') {
      const oauthTarget = consumeOAuthReturnPath();
      const destination = validateSafeReturnPath(oauthTarget || returnTo);
      navigate(destination, { replace: true });
    }
  }, [loading, user, isPasswordRecovery, mode, navigate, returnTo]);

  useEffect(() => {
    if (!cooldownUntil) {
      setCooldownRemaining(0);
      return;
    }
    const tick = () => {
      const rem = Math.max(0, Math.ceil((cooldownUntil - Date.now()) / 1000));
      setCooldownRemaining(rem);
      if (rem === 0) {
        setCooldownUntil(null);
        setFailedAttempts(0);
      }
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownUntil]);

  function switchMode(next: AuthMode) {
    setMode(next);
    setError(null);
    setInfo(null);
    setPassword('');
    setConfirmPassword('');
    setShowPassword(false);
    setShowConfirmPassword(false);
  }

  async function handleGoogleSignIn() {
    if (googleLoading || submitting) return;
    clearAuthError();
    setError(null);
    setInfo(null);
    setGoogleLoading(true);
    try {
      await signInWithGoogle(returnTo);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start Google Sign-In.');
      setGoogleLoading(false);
    }
  }

  async function handleResendConfirmation() {
    const target = pendingVerifyEmail || email;
    const checked = validateEmail(target);
    if (!checked.valid) {
      setError(checked.error || 'Enter a valid email address.');
      return;
    }
    setResending(true);
    setError(null);
    try {
      await resendVerificationEmail(checked.normalized);
      setInfo(`Verification email resent to ${checked.normalized}. Please check your inbox and spam folder.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not resend verification email.');
    } finally {
      setResending(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setInfo(null);

    if (mode === 'signin' && cooldownRemaining > 0) {
      setError(`Too many failed attempts. Please wait ${cooldownRemaining}s before trying again.`);
      return;
    }

    if (mode === 'recovery') {
      const strength = checkPasswordStrength(password);
      if (!strength.valid) {
        setError(`Password needs: ${strength.missingRequirements.join(', ')}.`);
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
      setSubmitting(true);
      try {
        await updatePassword(password);
        clearPasswordRecovery();
        setInfo('Password updated successfully. Redirecting to your workspace...');
        navigate(returnTo, { replace: true });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to update password.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // Validate & normalize email for signin, signup, reset
    const emailCheck = validateEmail(email);
    if (!emailCheck.valid) {
      setError(emailCheck.error || 'Enter a valid email address.');
      return;
    }
    setEmail(emailCheck.normalized);

    if (mode === 'signup') {
      if (!fullName.trim() || fullName.trim().length < 2) {
        setError('Enter your full name (at least 2 characters).');
        return;
      }
      const strength = checkPasswordStrength(password);
      if (!strength.valid) {
        setError(`Password does not meet security rules: ${strength.missingRequirements.join(', ')}.`);
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match. Re-enter both fields carefully.');
        return;
      }
    }

    if (mode === 'signin' && !password) {
      setError('Enter your password.');
      return;
    }

    setSubmitting(true);
    try {
      if (mode === 'signin') {
        await signIn(emailCheck.normalized, password);
        setFailedAttempts(0);
        setPendingVerifyEmail(null);
        navigate(returnTo, { replace: true });
      } else if (mode === 'signup') {
        const res = await signUp(emailCheck.normalized, password, fullName.trim());
        if (res.needsConfirmation) {
          setPendingVerifyEmail(emailCheck.normalized);
          setMode('signin');
          setPassword('');
          setConfirmPassword('');
          setInfo(
            `Account created for ${emailCheck.normalized}. Email verification is enabled — click the confirmation link sent to your inbox before signing in.`
          );
        } else {
          navigate(returnTo, { replace: true });
        }
      } else {
        await resetPassword(emailCheck.normalized);
        setInfo(`Password reset instructions sent to ${emailCheck.normalized}. Check your inbox and follow the recovery link.`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Authentication failed.';
      setError(msg);
      if (mode === 'signin') {
        if (/verify your email/i.test(msg)) {
          setPendingVerifyEmail(emailCheck.normalized);
        } else {
          const next = failedAttempts + 1;
          setFailedAttempts(next);
          if (next >= MAX_FAILED_ATTEMPTS) {
            setCooldownUntil(Date.now() + LOCKOUT_SECONDS * 1000);
            setError(`Too many failed sign-in attempts. Sign-in paused for ${LOCKOUT_SECONDS} seconds.`);
          }
        }
      }
    } finally {
      setSubmitting(false);
    }
  }

  const hasUrlOAuthParams =
    typeof window !== 'undefined' &&
    /(?:^|[?&#])(?:code|access_token|refresh_token)=/.test(
      `${window.location.search}${window.location.hash}`
    );
  const hasUrlOAuthError =
    typeof window !== 'undefined' &&
    /(?:^|[?&#])(?:error|error_description)=/.test(
      `${window.location.search}${window.location.hash}`
    );
  const isCallbackRoute =
    location.pathname === '/auth/callback' ||
    location.pathname === '/auth/callback/' ||
    location.pathname === '/callback' ||
    location.pathname === '/callback/';
  const isOAuthCallbackPending =
    loading && (hasUrlOAuthParams || (isCallbackRoute && !hasUrlOAuthError));

  if (isOAuthCallbackPending) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center px-6">
        <div className="flex items-center gap-2.5 rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-6 py-4 text-sm text-slate-700">
          <Loader2 className="h-4 w-4 animate-spin text-[#4F46E5]" />
          Completing Google sign-in...
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col lg:flex-row">
      {/* Left Context Panel */}
      <div className="lg:w-[46%] bg-[#FFFFFF] border-b lg:border-b-0 lg:border-r border-[#E2E8F0] px-8 py-10 lg:px-14 lg:py-16 flex flex-col justify-between">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#4F46E5] text-white">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              className="h-5 w-5"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M5 12h14" />
              <path d="M5 6h9" />
              <path d="M5 18h6" />
              <circle cx="17.5" cy="17.5" r="2.5" />
            </svg>
          </div>
          <span className="text-lg font-semibold tracking-tight text-[#0F172A]">HireFlow AI</span>
        </div>

        <div className="my-12 max-w-md">
          <h1 className="text-3xl lg:text-4xl font-semibold tracking-tight text-[#0F172A] leading-tight">
            Evidence-backed recruiting, built for clarity.
          </h1>
          <p className="mt-4 text-[15px] leading-relaxed text-slate-600">
            Screen bulk PDF and DOCX resumes against any Job Description, inspect transparent
            weighted score breakdowns, craft ready-to-publish job postings, and manage your
            shortlist pipeline from one workspace.
          </p>

          <dl className="mt-8 space-y-4 text-sm">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="h-4.5 w-4.5 text-[#065F46] shrink-0 mt-0.5" />
              <div>
                <dt className="font-medium text-[#0F172A]">Deterministic Weighted Scoring</dt>
                <dd className="text-slate-600">
                  Scores are calculated from structured resume evidence across configurable weights.
                </dd>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <ShieldCheck className="h-4.5 w-4.5 text-[#4F46E5] shrink-0 mt-0.5" />
              <div>
                <dt className="font-medium text-[#0F172A]">Private Supabase Workspace</dt>
                <dd className="text-slate-600">
                  Resumes stay in private Storage buckets protected by PostgreSQL Row Level Security.
                </dd>
              </div>
            </div>
          </dl>
        </div>

        <p className="text-xs text-slate-500">
          Screening recommendations assist review; recruiters always retain final hiring authority.
        </p>
      </div>

      {/* Right Auth Form Panel */}
      <div className="flex-1 flex items-center justify-center px-6 py-12 lg:px-12">
        <div className="w-full max-w-md">
          {!supabaseReady && (
            <div className="mb-6 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-5 text-sm text-[#92400E]">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5" />
                <div>
                  <h2 className="font-semibold text-[#78350F]">Supabase Connection Required</h2>
                  <p className="mt-1 leading-relaxed text-[#92400E]">
                    Configure your Supabase project environment variables to enable recruiter
                    authentication, PostgreSQL storage, and private resume uploads.
                  </p>
                  <ul className="mt-3 space-y-1 font-mono text-xs text-[#78350F]">
                    {!isSupabaseBrowserConfigured && (
                      <>
                        <li>• VITE_SUPABASE_URL</li>
                        <li>• VITE_SUPABASE_ANON_KEY</li>
                      </>
                    )}
                    {(configStatus?.missingVars || []).map((v) => (
                      <li key={v}>• {v}</li>
                    ))}
                  </ul>
                  <p className="mt-3 text-xs text-[#92400E]">
                    Apply SQL migrations in{' '}
                    <code className="font-mono bg-[#FEF3C7] px-1 py-0.5 rounded">
                      supabase/migrations/
                    </code>{' '}
                    in your Supabase SQL Editor, then configure variables in Settings → Secrets.
                  </p>
                </div>
              </div>
            </div>
          )}

          <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl p-7">
            <h2 className="text-xl font-semibold text-[#0F172A]">
              {mode === 'signin'
                ? 'Sign in to your workspace'
                : mode === 'signup'
                ? 'Create recruiter account'
                : mode === 'recovery'
                ? 'Set a new password'
                : 'Reset your password'}
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              {mode === 'signin'
                ? 'Access your jobs, screened candidates, and shortlist pipeline.'
                : mode === 'signup'
                ? 'Register with your real work email to save your recruiting workspace.'
                : mode === 'recovery'
                ? 'Choose a strong password for your recruiter account.'
                : 'Enter your registered email to receive a password reset link.'}
            </p>

            {/* Segmented Mode Tabs */}
            {(mode === 'signin' || mode === 'signup') && (
              <div className="mt-5 grid grid-cols-2 gap-1 p-1 bg-[#F1F5F9] rounded-lg">
                <button
                  type="button"
                  onClick={() => switchMode('signin')}
                  className={`py-2 text-xs font-medium rounded-md transition-colors ${
                    mode === 'signin'
                      ? 'bg-[#FFFFFF] text-[#0F172A] shadow-sm'
                      : 'text-slate-600 hover:text-[#0F172A]'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => switchMode('signup')}
                  className={`py-2 text-xs font-medium rounded-md transition-colors ${
                    mode === 'signup'
                      ? 'bg-[#FFFFFF] text-[#0F172A] shadow-sm'
                      : 'text-slate-600 hover:text-[#0F172A]'
                  }`}
                >
                  Create Account
                </button>
              </div>
            )}

            {/* Google Sign-In (Sign In & Create Account) */}
            {(mode === 'signin' || mode === 'signup') && (
              <div className="mt-5 space-y-4">
                <button
                  type="button"
                  disabled={googleLoading || submitting || !supabaseReady}
                  onClick={() => void handleGoogleSignIn()}
                  className="w-full h-10 px-4 rounded-lg border border-[#CBD5E1] bg-[#FFFFFF] hover:bg-[#F8FAFC] active:bg-[#F1F5F9] text-sm font-medium text-[#0F172A] flex items-center justify-center gap-2.5 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {googleLoading ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin text-[#4F46E5]" />
                      <span>Redirecting to Google...</span>
                    </>
                  ) : (
                    <>
                      <GoogleIcon className="h-4.5 w-4.5 shrink-0" />
                      <span>Continue with Google</span>
                    </>
                  )}
                </button>

                <div className="relative flex items-center">
                  <div className="flex-1 border-t border-[#E2E8F0]" />
                  <span className="px-3 text-[11px] font-medium uppercase tracking-wider text-slate-400">
                    OR
                  </span>
                  <div className="flex-1 border-t border-[#E2E8F0]" />
                </div>
              </div>
            )}

            <form onSubmit={handleSubmit} noValidate className={`${mode === 'signin' || mode === 'signup' ? 'mt-4' : 'mt-5'} space-y-4`}>
              {mode === 'signup' && (
                <div>
                  <label htmlFor="full-name" className="block text-sm font-medium text-slate-700 mb-1.5">
                    Full name
                  </label>
                  <input
                    id="full-name"
                    type="text"
                    required
                    autoComplete="name"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Alex Morgan"
                    className="w-full h-10 px-3 rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] text-sm text-[#0F172A] placeholder:text-slate-400 focus:border-[#4F46E5] focus:outline-none focus:ring-2 focus:ring-[#4F46E5]/15"
                  />
                </div>
              )}

              {mode !== 'recovery' && (
                <div>
                  <label htmlFor="email" className="block text-sm font-medium text-slate-700 mb-1.5">
                    Work email
                  </label>
                  <input
                    id="email"
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    onBlur={() => {
                      if (email) setEmail(email.trim().toLowerCase());
                    }}
                    placeholder="you@company.com"
                    className="w-full h-10 px-3 rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] text-sm text-[#0F172A] placeholder:text-slate-400 focus:border-[#4F46E5] focus:outline-none focus:ring-2 focus:ring-[#4F46E5]/15"
                  />
                </div>
              )}

              {mode !== 'reset' && (
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label htmlFor="password" className="block text-sm font-medium text-slate-700">
                      {mode === 'recovery' ? 'New password' : 'Password'}
                    </label>
                    {mode === 'signin' && (
                      <button
                        type="button"
                        onClick={() => switchMode('reset')}
                        className="text-xs font-medium text-[#4F46E5] hover:text-[#4338CA]"
                      >
                        Forgot password?
                      </button>
                    )}
                  </div>
                  <div className="relative">
                    <input
                      id="password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={
                        mode === 'signin'
                          ? 'Enter your password'
                          : 'Min 8 chars, upper/lower, number & symbol'
                      }
                      className="w-full h-10 pl-3 pr-10 rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] text-sm text-[#0F172A] placeholder:text-slate-400 focus:border-[#4F46E5] focus:outline-none focus:ring-2 focus:ring-[#4F46E5]/15"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>

                  {(mode === 'signup' || mode === 'recovery') && (
                    <PasswordStrengthMeter password={password} />
                  )}
                </div>
              )}

              {(mode === 'signup' || mode === 'recovery') && (
                <div>
                  <label
                    htmlFor="confirm-password"
                    className="block text-sm font-medium text-slate-700 mb-1.5"
                  >
                    Confirm password
                  </label>
                  <div className="relative">
                    <input
                      id="confirm-password"
                      type={showConfirmPassword ? 'text' : 'password'}
                      required
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter password"
                      className={`w-full h-10 pl-3 pr-10 rounded-lg border bg-[#FFFFFF] text-sm text-[#0F172A] placeholder:text-slate-400 focus:outline-none focus:ring-2 ${
                        confirmPassword && confirmPassword !== password
                          ? 'border-[#FCA5A5] focus:border-[#991B1B] focus:ring-[#991B1B]/15'
                          : 'border-[#E2E8F0] focus:border-[#4F46E5] focus:ring-[#4F46E5]/15'
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmPassword((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700"
                      aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                    >
                      {showConfirmPassword ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                  {confirmPassword && confirmPassword !== password && (
                    <p className="mt-1 text-xs text-[#991B1B]">Passwords do not match.</p>
                  )}
                </div>
              )}

              {error && (
                <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-sm text-[#991B1B]">
                  {error}
                </div>
              )}

              {info && (
                <div className="rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] px-3.5 py-2.5 text-sm text-[#065F46]">
                  {info}
                </div>
              )}

              {pendingVerifyEmail && mode === 'signin' && (
                <button
                  type="button"
                  disabled={resending}
                  onClick={() => void handleResendConfirmation()}
                  className="w-full h-9 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] hover:bg-[#F1F5F9] text-xs font-medium text-[#4F46E5] disabled:opacity-60"
                >
                  {resending ? 'Sending verification email...' : `Resend verification email to ${pendingVerifyEmail}`}
                </button>
              )}

              <button
                type="submit"
                disabled={submitting || googleLoading || !supabaseReady || (mode === 'signin' && cooldownRemaining > 0)}
                className="w-full h-10 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white text-sm font-medium flex items-center justify-center gap-2 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {submitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <>
                    <span>
                      {mode === 'signin'
                        ? cooldownRemaining > 0
                          ? `Wait ${cooldownRemaining}s`
                          : 'Sign In'
                        : mode === 'signup'
                        ? 'Create Account'
                        : mode === 'recovery'
                        ? 'Update Password'
                        : 'Send Reset Link'}
                    </span>
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </button>

              {(mode === 'reset' || mode === 'recovery') && (
                <button
                  type="button"
                  onClick={() => {
                    clearPasswordRecovery();
                    switchMode('signin');
                  }}
                  className="w-full text-center text-xs font-medium text-slate-600 hover:text-[#0F172A] pt-1"
                >
                  Back to sign in
                </button>
              )}
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
