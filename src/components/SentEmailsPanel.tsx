import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Info,
  Loader2,
  Mail,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  EMAIL_DRAFT_TYPE_LABELS,
  EMAIL_DRAFT_TYPE_ORDER,
  type EmailDraftType,
  type EmailSendLog,
  type EmailSendStatus,
} from '../types';

interface SentEmailsPanelProps {
  logs: EmailSendLog[];
  loading: boolean;
  migrationRequired: boolean;
  canRetry: boolean;
  onRetryDraft: (log: EmailSendLog) => void;
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function StatusLabel({ status }: { status: EmailSendStatus }) {
  if (status === 'sent') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700">
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
        Sent
      </span>
    );
  }
  if (status === 'failed') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-rose-700">
        <AlertCircle className="h-3.5 w-3.5 shrink-0" />
        Failed
      </span>
    );
  }
  if (status === 'sending') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#4F46E5]">
        <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
        Sending
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600">
      <Clock className="h-3.5 w-3.5 shrink-0" />
      Pending
    </span>
  );
}

function templateLabel(draftType: string | null | undefined): string {
  if (!draftType) return 'Email';
  return EMAIL_DRAFT_TYPE_LABELS[draftType as EmailDraftType] || draftType;
}

export function SentEmailsPanel({
  logs,
  loading,
  migrationRequired,
  canRetry,
  onRetryDraft,
}: SentEmailsPanelProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<EmailSendStatus | 'all'>('all');
  const [templateFilter, setTemplateFilter] = useState<EmailDraftType | 'all'>('all');
  const [selectedLog, setSelectedLog] = useState<EmailSendLog | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((log) => {
      if (statusFilter !== 'all' && log.send_status !== statusFilter) return false;
      if (templateFilter !== 'all' && log.draft_type !== templateFilter) return false;
      if (!q) return true;
      return (
        (log.candidate_name || '').toLowerCase().includes(q) ||
        log.recipient_email.toLowerCase().includes(q) ||
        log.sender_email.toLowerCase().includes(q) ||
        log.subject.toLowerCase().includes(q) ||
        (log.job_title || '').toLowerCase().includes(q)
      );
    });
  }, [logs, search, statusFilter, templateFilter]);

  return (
    <div className="space-y-4">
      {migrationRequired && (
        <div
          role="status"
          className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900"
        >
          Run Supabase migration <span className="font-mono">0005_gmail_direct_send.sql</span> to enable sent email history.
        </div>
      )}

      {/* Honest Delivery Disclaimer */}
      <div className="flex items-start gap-2 rounded-xl border border-[#E2E8F0] bg-white px-4 py-2.5 text-xs text-slate-600">
        <Info className="h-4 w-4 text-[#4F46E5] shrink-0 mt-0.5" />
        <span>
          A status of <strong className="font-semibold text-emerald-700">Sent</strong> means the Gmail API accepted your message. Gmail acceptance does not guarantee delivery to the recipient&apos;s inbox. Failed attempts are never shown as sent.
        </span>
      </div>

      {/* Filters */}
      <div className="rounded-xl border border-[#E2E8F0] bg-white p-3.5 grid grid-cols-1 md:grid-cols-12 gap-2.5 items-center">
        <div className="md:col-span-6 relative">
          <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search candidate, recipient, sender, subject, or job..."
            aria-label="Search sent emails"
            className="w-full h-9 pl-9 pr-8 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-xs text-[#0F172A] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#4F46E5]"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="md:col-span-3">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as EmailSendStatus | 'all')}
            aria-label="Filter by sending status"
            className="w-full h-9 px-3 rounded-lg border border-[#E2E8F0] bg-white text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#4F46E5]"
          >
            <option value="all">All Statuses</option>
            <option value="sent">Sent</option>
            <option value="failed">Failed</option>
            <option value="sending">Sending</option>
            <option value="pending">Pending</option>
          </select>
        </div>

        <div className="md:col-span-3">
          <select
            value={templateFilter}
            onChange={(e) => setTemplateFilter(e.target.value as EmailDraftType | 'all')}
            aria-label="Filter by email template"
            className="w-full h-9 px-3 rounded-lg border border-[#E2E8F0] bg-white text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#4F46E5]"
          >
            <option value="all">All Templates</option>
            {EMAIL_DRAFT_TYPE_ORDER.map((t) => (
              <option key={t} value={t}>
                {EMAIL_DRAFT_TYPE_LABELS[t]}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Table */}
      <div className="rounded-xl border border-[#E2E8F0] bg-white overflow-hidden">
        {loading ? (
          <div className="p-10 flex items-center justify-center gap-2 text-xs text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin text-[#4F46E5]" />
            Loading sent email history...
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <Mail className="h-6 w-6 text-slate-300 mx-auto" />
            <p className="text-xs font-medium text-slate-700">
              {logs.length === 0
                ? 'No sent emails yet.'
                : 'No delivery records match your filters.'}
            </p>
            <p className="text-[11px] text-slate-500">
              {logs.length === 0
                ? 'Emails sent through your connected Gmail account will appear here with acceptance status.'
                : 'Try adjusting your search or filter selections.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[820px]">
              <thead>
                <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[11px] font-medium text-slate-500">
                  <th className="py-2.5 px-4">Candidate</th>
                  <th className="py-2.5 px-4">Recipient</th>
                  <th className="py-2.5 px-4">Subject</th>
                  <th className="py-2.5 px-4">Sender</th>
                  <th className="py-2.5 px-4">Job</th>
                  <th className="py-2.5 px-4">Template</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4">Date & Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F9] text-xs">
                {filtered.map((log) => (
                  <tr
                    key={log.id}
                    onClick={() => setSelectedLog(log)}
                    className="hover:bg-[#F8FAFC] cursor-pointer transition-colors"
                  >
                    <td className="py-3 px-4 font-medium text-[#0F172A] whitespace-nowrap">
                      {log.candidate_name || 'Candidate'}
                    </td>
                    <td className="py-3 px-4 text-slate-600 max-w-[180px] truncate">
                      {log.recipient_email}
                    </td>
                    <td className="py-3 px-4 text-[#0F172A] max-w-[240px] truncate">
                      {log.subject}
                    </td>
                    <td className="py-3 px-4 text-slate-500 max-w-[180px] truncate">
                      {log.sender_email}
                    </td>
                    <td className="py-3 px-4 text-slate-600 max-w-[160px] truncate">
                      {log.job_title || '—'}
                    </td>
                    <td className="py-3 px-4 text-[#4F46E5] whitespace-nowrap">
                      {templateLabel(log.draft_type)}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <StatusLabel status={log.send_status} />
                    </td>
                    <td className="py-3 px-4 text-slate-500 tabular-nums whitespace-nowrap">
                      {formatDateTime(log.sent_at || log.created_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Details Modal */}
      {selectedLog && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="sent-detail-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-[1px] p-4"
        >
          <div className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-xl border border-[#E2E8F0] bg-white shadow-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-[#F1F5F9] flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 id="sent-detail-title" className="text-sm font-semibold text-[#0F172A]">
                    Email Details
                  </h3>
                  <StatusLabel status={selectedLog.send_status} />
                </div>
                <p className="text-xs text-slate-500 mt-0.5 truncate">{selectedLog.subject}</p>
              </div>
              <button
                type="button"
                aria-label="Close details"
                onClick={() => setSelectedLog(null)}
                className="text-slate-400 hover:text-slate-700 p-1 rounded"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              {selectedLog.send_status === 'failed' && selectedLog.error_message && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800 flex items-start gap-2">
                  <AlertCircle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{selectedLog.error_message}</span>
                </div>
              )}

              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2.5 text-xs pb-4 border-b border-[#F1F5F9]">
                <div>
                  <dt className="text-slate-400 text-[11px]">Candidate</dt>
                  <dd className="text-[#0F172A] font-medium">
                    {selectedLog.candidate_name || 'Candidate'}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-400 text-[11px]">Job Opening</dt>
                  <dd className="text-[#0F172A] font-medium">{selectedLog.job_title || '—'}</dd>
                </div>
                <div>
                  <dt className="text-slate-400 text-[11px]">From (Sender Gmail)</dt>
                  <dd className="text-slate-700 font-medium break-all">{selectedLog.sender_email}</dd>
                </div>
                <div>
                  <dt className="text-slate-400 text-[11px]">To (Recipient)</dt>
                  <dd className="text-slate-700 font-medium break-all">{selectedLog.recipient_email}</dd>
                </div>
                <div>
                  <dt className="text-slate-400 text-[11px]">Template</dt>
                  <dd className="text-[#4F46E5] font-medium">
                    {templateLabel(selectedLog.draft_type)}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-400 text-[11px]">
                    {selectedLog.send_status === 'sent' ? 'Accepted by Gmail At' : 'Attempted At'}
                  </dt>
                  <dd className="text-slate-700 tabular-nums">
                    {formatDateTime(selectedLog.sent_at || selectedLog.created_at)}
                  </dd>
                </div>
                {selectedLog.provider_message_id && (
                  <div className="sm:col-span-2">
                    <dt className="text-slate-400 text-[11px]">Gmail Message ID</dt>
                    <dd className="font-mono text-[11px] text-slate-600 break-all">
                      {selectedLog.provider_message_id}
                    </dd>
                  </div>
                )}
              </dl>

              <div className="space-y-1.5">
                <div className="text-[11px] font-medium text-slate-500">Message Snapshot</div>
                <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-4 text-xs text-slate-800 whitespace-pre-wrap leading-relaxed max-h-72 overflow-y-auto">
                  {selectedLog.body_snapshot || 'No message body snapshot recorded.'}
                </div>
              </div>

              {selectedLog.send_status === 'sent' && (
                <p className="text-[11px] text-slate-500">
                  Gmail accepted this message for delivery. Acceptance does not guarantee delivery to the recipient&apos;s inbox.
                </p>
              )}
            </div>

            <div className="px-5 py-3 border-t border-[#F1F5F9] bg-[#F8FAFC] flex items-center justify-end gap-2">
              {selectedLog.send_status === 'failed' && selectedLog.email_draft_id && (
                <button
                  type="button"
                  disabled={!canRetry}
                  onClick={() => {
                    const target = selectedLog;
                    setSelectedLog(null);
                    onRetryDraft(target);
                  }}
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white text-xs font-medium disabled:opacity-50"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Open &amp; Retry
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedLog(null)}
                className="h-8 px-3 rounded-lg border border-[#E2E8F0] bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
