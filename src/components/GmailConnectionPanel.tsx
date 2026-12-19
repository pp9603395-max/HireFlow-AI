import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Mail,
  RefreshCw,
  ShieldCheck,
  Unplug,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { apiFetch } from '../lib/api';
import type { GmailIntegrationStatus } from '../types';
import { useToast } from './Toast';

interface GmailConnectionPanelProps {
  status: GmailIntegrationStatus | null;
  loading: boolean;
  onRefresh: () => Promise<void>;
}

export function GmailConnectionPanel({
  status,
  loading,
  onRefresh,
}: GmailConnectionPanelProps) {
  const { notify } = useToast();
  const [connecting, setConnecting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  useEffect(() => {
    function handleMessage(event: MessageEvent) {
      if (event.origin !== window.location.origin) return;
      if (popupRef.current && event.source && event.source !== popupRef.current) return;

      const data = event.data as { type?: string; email?: string; error?: string } | null;
      if (!data || typeof data.type !== 'string') return;

      if (data.type === 'GMAIL_OAUTH_SUCCESS') {
        setConnecting(false);
        if (pollTimerRef.current) {
          window.clearInterval(pollTimerRef.current);
          pollTimerRef.current = null;
        }
        notify(
          data.email
            ? `Connected Gmail account: ${data.email}`
            : 'Gmail account connected successfully.',
          'success'
        );
        void onRefresh();
      } else if (data.type === 'GMAIL_OAUTH_ERROR') {
        setConnecting(false);
        if (pollTimerRef.current) {
          window.clearInterval(pollTimerRef.current);
          pollTimerRef.current = null;
        }
        notify(data.error || 'Could not connect Gmail account.', 'error');
        void onRefresh();
      }
    }

    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      if (pollTimerRef.current) {
        window.clearInterval(pollTimerRef.current);
      }
    };
  }, [notify, onRefresh]);

  async function handleConnect() {
    setConnecting(true);
    try {
      const res = await apiFetch<{ url: string }>('/api/integrations/gmail/connect', {
        credentials: 'include',
      });
      const width = 560;
      const height = 680;
      const left = window.screenX + Math.max(0, (window.outerWidth - width) / 2);
      const top = window.screenY + Math.max(0, (window.outerHeight - height) / 2);
      const popup = window.open(
        res.url,
        'hireflow_gmail_oauth',
        `width=${width},height=${height},left=${left},top=${top},noopener=no`
      );
      if (!popup) {
        setConnecting(false);
        notify('Pop-up blocked by browser. Allow pop-ups for this site and try again.', 'error');
        return;
      }
      popupRef.current = popup;
      if (pollTimerRef.current) window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = window.setInterval(() => {
        if (popup.closed) {
          if (pollTimerRef.current) {
            window.clearInterval(pollTimerRef.current);
            pollTimerRef.current = null;
          }
          popupRef.current = null;
          setConnecting(false);
          void onRefresh();
        }
      }, 600);
    } catch (err) {
      setConnecting(false);
      notify(
        err instanceof Error ? err.message : 'Unable to start Gmail connection.',
        'error'
      );
    }
  }

  async function handleDisconnect() {
    setDisconnecting(true);
    try {
      await apiFetch('/api/integrations/gmail/disconnect', { method: 'POST' });
      setConfirmDisconnect(false);
      notify('Gmail account disconnected and stored authorization cleared.', 'success');
      await onRefresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to disconnect Gmail.', 'error');
    } finally {
      setDisconnecting(false);
    }
  }

  const isConnected = Boolean(status?.connected && status?.connected_email);
  const needsReconnect =
    status?.connection_status === 'expired' ||
    status?.connection_status === 'revoked' ||
    status?.connection_status === 'error';

  return (
    <section
      aria-label="Gmail sending account status"
      className="rounded-xl border border-[#E2E8F0] bg-white px-4 py-3.5"
    >
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div
            className={`h-9 w-9 rounded-lg flex items-center justify-center shrink-0 border ${
              isConnected
                ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                : needsReconnect
                ? 'bg-amber-50 border-amber-200 text-amber-700'
                : 'bg-[#EEF2FF] border-[#E0E7FF] text-[#4F46E5]'
            }`}
          >
            <Mail className="h-4 w-4" />
          </div>

          <div className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xs font-semibold text-[#0F172A]">
                Direct Email Sending (Gmail)
              </h2>
              {loading ? (
                <span className="text-[11px] text-slate-400">Checking status...</span>
              ) : isConnected ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Connected
                </span>
              ) : needsReconnect ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-700">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  {status?.connection_status === 'expired' ? 'Expired' : 'Reconnect required'}
                </span>
              ) : (
                <span className="text-[11px] font-medium text-slate-500">Disconnected</span>
              )}
            </div>

            {isConnected ? (
              <p className="text-xs text-slate-600 truncate">
                Sending account:{' '}
                <strong className="font-semibold text-[#0F172A]">
                  {status?.connected_email}
                </strong>
                <span className="text-slate-400"> · Send-only permission (no inbox access)</span>
              </p>
            ) : needsReconnect ? (
              <p className="text-xs text-amber-800">
                {status?.last_error ||
                  'Your Gmail sending authorization expired or was revoked. Reconnect to continue sending emails directly.'}
              </p>
            ) : status && !status.configured ? (
              <p className="text-xs text-slate-600">
                Direct sending requires Google OAuth server configuration (
                <span className="font-mono text-[11px]">
                  {status.missingVars.length > 0
                    ? status.missingVars.join(', ')
                    : 'GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET'}
                </span>
                ). Copy, download TXT, and Open Mail remain available.
              </p>
            ) : status?.migrationRequired ? (
              <p className="text-xs text-amber-800">
                Run Supabase migration <span className="font-mono text-[11px]">0005_gmail_direct_send.sql</span> to enable Gmail connection storage and sent email history.
              </p>
            ) : (
              <p className="text-xs text-slate-600">
                Connect your Gmail account to send reviewed drafts directly from HireFlow AI. Copy, download TXT, and Open Mail stay available anytime.
              </p>
            )}

            {status && !status.encryptionKeyConfigured && status.configured && (
              <p className="text-[11px] text-amber-700 flex items-center gap-1 pt-0.5">
                <AlertCircle className="h-3 w-3 shrink-0" />
                Set <span className="font-mono">GMAIL_TOKEN_ENCRYPTION_KEY</span> on the server so connections persist across restarts.
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {isConnected ? (
            confirmDisconnect ? (
              <>
                <span className="text-[11px] text-slate-600">Disconnect Gmail?</span>
                <button
                  type="button"
                  disabled={disconnecting}
                  onClick={() => void handleDisconnect()}
                  className="inline-flex items-center gap-1 h-8 px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-medium disabled:opacity-50"
                >
                  {disconnecting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Confirm
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDisconnect(false)}
                  className="h-8 px-2.5 rounded-lg border border-[#E2E8F0] bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
              </>
            ) : (
              <>
                <span className="hidden xl:inline-flex items-center gap-1 text-[11px] text-slate-500 mr-1">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                  gmail.send only
                </span>
                <button
                  type="button"
                  onClick={() => void handleConnect()}
                  disabled={connecting || !status?.configured}
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-[#E2E8F0] bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 disabled:opacity-50"
                >
                  {connecting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" />
                  )}
                  Reconnect
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDisconnect(true)}
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-[#E2E8F0] bg-white hover:bg-rose-50 hover:border-rose-200 hover:text-rose-700 text-xs font-medium text-slate-700"
                >
                  <Unplug className="h-3.5 w-3.5" />
                  Disconnect Gmail
                </button>
              </>
            )
          ) : (
            <button
              type="button"
              disabled={loading || connecting || !status?.configured || Boolean(status?.migrationRequired)}
              onClick={() => void handleConnect()}
              className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white text-xs font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:ring-[#4F46E5]"
            >
              {connecting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Mail className="h-3.5 w-3.5" />
              )}
              {connecting
                ? 'Waiting for Google...'
                : needsReconnect
                ? 'Reconnect Gmail Account'
                : 'Connect Gmail Account'}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
