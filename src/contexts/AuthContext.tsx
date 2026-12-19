import type { Session, User } from '@supabase/supabase-js';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { apiFetch } from '../lib/api';
import { clearOAuthReturnPath, saveOAuthReturnPath, validateSafeReturnPath } from '../lib/routing';
import { isSupabaseBrowserConfigured, supabase } from '../lib/supabase';
import { normalizeEmail } from '../lib/validation';
import type { BackendConfigStatus, Profile } from '../types';

interface AuthContextValue {
  session: Session | null;
  user: User | null;
  profile: Profile | null;
  loading: boolean;
  authError: string | null;
  clearAuthError: () => void;
  isPasswordRecovery: boolean;
  clearPasswordRecovery: () => void;
  configStatus: BackendConfigStatus | null;
  signIn: (email: string, password: string) => Promise<void>;
  signInWithGoogle: (returnTo?: string) => Promise<void>;
  signUp: (email: string, password: string, fullName: string) => Promise<{ needsConfirmation: boolean }>;
  signOut: () => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  updatePassword: (newPassword: string) => Promise<void>;
  resendVerificationEmail: (email: string) => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const googleAuthInFlightRef = useRef(false);
  const [isPasswordRecovery, setIsPasswordRecovery] = useState(() => {
    if (typeof window === 'undefined') return false;
    return (
      window.location.hash.includes('type=recovery') ||
      window.location.search.includes('type=recovery')
    );
  });
  const [configStatus, setConfigStatus] = useState<BackendConfigStatus | null>(null);

  const clearAuthError = useCallback(() => {
    setAuthError(null);
  }, []);

  const clearPasswordRecovery = useCallback(() => {
    setIsPasswordRecovery(false);
    if (typeof window !== 'undefined') {
      const cleanUrl = window.location.pathname;
      if (window.location.hash.includes('type=recovery') || window.location.search.includes('type=recovery')) {
        window.history.replaceState({}, document.title, cleanUrl);
      }
    }
  }, []);

  const refreshProfile = useCallback(async () => {
    if (!supabase) return;
    try {
      const data = await apiFetch<Profile>('/api/profile');
      setProfile(data);
    } catch {
      // Non-fatal while backend initializes or user signs out
    }
  }, []);

  useEffect(() => {
    let active = true;

    async function loadConfigStatus() {
      try {
        const res = await fetch('/api/config/status');
        if (res.ok && active) {
          const status = (await res.json()) as BackendConfigStatus;
          setConfigStatus(status);
        }
      } catch {
        if (active) {
          setConfigStatus({
            supabaseConfigured: false,
            geminiConfigured: false,
            missingVars: ['Backend unreachable'],
          });
        }
      }
    }

    async function init() {
      if (!supabase) {
        if (active) setLoading(false);
        return;
      }

      let initErrorMsg: string | null = null;
      const hasUrlErrorParam =
        typeof window !== 'undefined' &&
        /(?:^|[?&#])(?:error|error_description)=/.test(
          `${window.location.search}${window.location.hash}`
        );

      try {
        const initResult = await supabase.auth.initialize();
        if (initResult?.error && !hasUrlErrorParam) {
          initErrorMsg = initResult.error.message;
        }
      } catch (err) {
        if (!hasUrlErrorParam) {
          initErrorMsg = err instanceof Error ? err.message : 'Authentication initialization failed.';
        }
      }

      const { data, error: sessionError } = await supabase.auth.getSession();
      let resolvedSession = data.session;

      // Fallback: if an OAuth ?code=... arrived without an active session (e.g. skipped verifier check),
      // attempt explicit code exchange and surface a clean error if invalid/expired.
      if (!resolvedSession && !hasUrlErrorParam && typeof window !== 'undefined') {
        const currentUrl = new URL(window.location.href);
        const oauthCode = currentUrl.searchParams.get('code')?.trim();
        if (oauthCode) {
          try {
            const { data: exchangeData, error: exchangeError } =
              await supabase.auth.exchangeCodeForSession(oauthCode);
            if (exchangeData?.session) {
              resolvedSession = exchangeData.session;
              initErrorMsg = null;
            } else if (exchangeError && !initErrorMsg) {
              initErrorMsg = exchangeError.message;
            }
          } catch (err) {
            if (!initErrorMsg) {
              initErrorMsg = err instanceof Error ? err.message : 'Unable to verify Google sign-in.';
            }
          } finally {
            currentUrl.searchParams.delete('code');
            currentUrl.searchParams.delete('flow_id');
            window.history.replaceState(
              window.history.state,
              document.title,
              `${currentUrl.pathname}${currentUrl.search}${currentUrl.hash}`
            );
          }
        }
      }

      if (!initErrorMsg && sessionError && !hasUrlErrorParam) {
        initErrorMsg = sessionError.message;
      }

      if (active) {
        if (initErrorMsg && !resolvedSession) {
          setAuthError(initErrorMsg);
        }
        setSession(resolvedSession);
        setUser(resolvedSession?.user ?? null);
        setLoading(false);
      }
      if (resolvedSession?.user) {
        await refreshProfile();
      }
    }

    void loadConfigStatus();
    void init();

    if (!supabase) return () => { active = false; };

    const { data: listener } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!active) return;
      if (event === 'PASSWORD_RECOVERY') {
        setIsPasswordRecovery(true);
      }
      setSession(nextSession);
      setUser(nextSession?.user ?? null);
      if (nextSession?.user) {
        void refreshProfile();
      } else {
        setProfile(null);
      }
    });

    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, [refreshProfile]);

  const signIn = useCallback(async (email: string, password: string) => {
    if (!supabase || !isSupabaseBrowserConfigured) {
      throw new Error('Supabase Auth is not configured.');
    }
    const cleanEmail = normalizeEmail(email);
    const { error } = await supabase.auth.signInWithPassword({ email: cleanEmail, password });
    if (error) {
      if (/email not confirmed/i.test(error.message)) {
        throw new Error('Please verify your email address before signing in. Check your inbox for the confirmation link.');
      }
      if (/invalid login credentials/i.test(error.message)) {
        throw new Error('Incorrect email or password. Please check your credentials and try again.');
      }
      throw new Error(error.message);
    }
  }, []);

  const signInWithGoogle = useCallback(async (returnTo?: string) => {
    if (!supabase || !isSupabaseBrowserConfigured) {
      throw new Error('Supabase Auth is not configured.');
    }
    if (googleAuthInFlightRef.current) {
      return;
    }

    googleAuthInFlightRef.current = true;
    setAuthError(null);
    saveOAuthReturnPath(validateSafeReturnPath(returnTo));

    try {
      const { data, error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          // Basic identity sign-in only; never request Gmail sending scopes here.
          redirectTo: `${window.location.origin}/auth/callback`,
        },
      });

      if (error) {
        clearOAuthReturnPath();
        googleAuthInFlightRef.current = false;
        if (/provider is not enabled|unsupported provider/i.test(error.message)) {
          throw new Error(
            'Google Sign-In is not enabled in Supabase Auth yet. Enable the Google provider in your Supabase Dashboard under Authentication → Providers.'
          );
        }
        throw new Error(error.message || 'Unable to start Google Sign-In. Please try again.');
      }

      if (!data?.url) {
        clearOAuthReturnPath();
        googleAuthInFlightRef.current = false;
        throw new Error('Google Sign-In did not return a valid authorization URL.');
      }
    } catch (err) {
      clearOAuthReturnPath();
      googleAuthInFlightRef.current = false;
      throw err;
    }
  }, []);

  const signUp = useCallback(async (email: string, password: string, fullName: string) => {
    if (!supabase || !isSupabaseBrowserConfigured) {
      throw new Error('Supabase Auth is not configured.');
    }
    const cleanEmail = normalizeEmail(email);
    const { data, error } = await supabase.auth.signUp({
      email: cleanEmail,
      password,
      options: {
        emailRedirectTo: `${window.location.origin}/auth`,
        data: { full_name: fullName.trim() },
      },
    });
    if (error) {
      if (/already registered/i.test(error.message)) {
        throw new Error('An account with this email already exists. Try signing in or resetting your password.');
      }
      throw new Error(error.message);
    }
    // Supabase returns an empty identities array if email already exists & confirmations are on
    if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
      throw new Error('An account with this email may already exist. Try signing in or resetting your password.');
    }
    return { needsConfirmation: !data.session };
  }, []);

  const signOut = useCallback(async () => {
    if (!supabase) return;
    try {
      const { error } = await supabase.auth.signOut();
      if (error) {
        await supabase.auth.signOut({ scope: 'local' });
      }
    } catch {
      await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined);
    }
    googleAuthInFlightRef.current = false;
    clearOAuthReturnPath();
    clearPasswordRecovery();
    setAuthError(null);
    setSession(null);
    setUser(null);
    setProfile(null);
  }, [clearPasswordRecovery]);

  const resetPassword = useCallback(async (email: string) => {
    if (!supabase) throw new Error('Supabase Auth is not configured.');
    const cleanEmail = normalizeEmail(email);
    const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
      redirectTo: `${window.location.origin}/auth?type=recovery`,
    });
    if (error) throw new Error(error.message);
  }, []);

  const updatePassword = useCallback(async (newPassword: string) => {
    if (!supabase) throw new Error('Supabase Auth is not configured.');
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) throw new Error(error.message);
  }, []);

  const resendVerificationEmail = useCallback(async (email: string) => {
    if (!supabase) throw new Error('Supabase Auth is not configured.');
    const cleanEmail = normalizeEmail(email);
    const { error } = await supabase.auth.resend({
      type: 'signup',
      email: cleanEmail,
      options: {
        emailRedirectTo: `${window.location.origin}/auth`,
      },
    });
    if (error) throw new Error(error.message);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        session,
        user,
        profile,
        loading,
        authError,
        clearAuthError,
        isPasswordRecovery,
        clearPasswordRecovery,
        configStatus,
        signIn,
        signInWithGoogle,
        signUp,
        signOut,
        resetPassword,
        updatePassword,
        resendVerificationEmail,
        refreshProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
