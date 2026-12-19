import {
  AlertCircle,
  AlertTriangle,
  Check,
  ChevronDown,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  FileText,
  History,
  Info,
  Loader2,
  Mail,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Send,
  Sparkles,
  Trash2,
  User,
  X,
  CheckCircle2,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GmailConnectionPanel } from '../components/GmailConnectionPanel';
import { SentEmailsPanel } from '../components/SentEmailsPanel';
import { useToast } from '../components/Toast';
import { apiFetch } from '../lib/api';
import {
  EMAIL_DRAFT_TYPE_LABELS,
  EMAIL_DRAFT_TYPE_ORDER,
  EMAIL_TONE_LABELS,
  PRIMARY_EMAIL_TONES,
  type Candidate,
  type EmailDraftRecord,
  type EmailDraftType,
  type EmailDraftVersion,
  type EmailSendLog,
  type EmailTone,
  type GmailIntegrationStatus,
} from '../types';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isValidEmail(email: string | null | undefined): email is string {
  return Boolean(email && EMAIL_RE.test(email.trim()));
}

function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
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

function slugifyFilePart(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'draft';
}

interface GenerateDraftResponse {
  draft: EmailDraftRecord & { type?: EmailDraftType };
  persisted?: boolean;
  persistenceWarning?: string | null;
}

interface RegenerateDraftResponse {
  subject: string;
  body: string;
  type: EmailDraftType;
  tone: EmailTone;
  target: 'full' | 'subject' | 'body';
}

type RegenTarget = 'full' | 'subject' | 'body';

export function CommunicationPage({ refreshToken }: { refreshToken: number }) {
  const { notify } = useToast();

  // Remote data state
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [drafts, setDrafts] = useState<EmailDraftRecord[]>([]);
  const [sendLogs, setSendLogs] = useState<EmailSendLog[]>([]);
  const [sendLogsMigrationRequired, setSendLogsMigrationRequired] = useState(false);
  const [gmailStatus, setGmailStatus] = useState<GmailIntegrationStatus | null>(null);
  const [gmailLoading, setGmailLoading] = useState(true);
  const [workspaceTab, setWorkspaceTab] = useState<'drafts' | 'sent'>('drafts');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [migrationRequired, setMigrationRequired] = useState(false);

  // Direct send state
  const [sendModalOpen, setSendModalOpen] = useState(false);
  const [sendRecipient, setSendRecipient] = useState('');
  const [sendIdempotencyKey, setSendIdempotencyKey] = useState('');
  const [sendIsRetry, setSendIsRetry] = useState(false);
  const [sendingEmail, setSendingEmail] = useState(false);
  const [lastSendResult, setLastSendResult] = useState<{
    status: 'sent' | 'failed';
    message: string;
    messageId?: string | null;
    needsReconnect?: boolean;
  } | null>(null);

  // Generation toolbar state
  const [candidateId, setCandidateId] = useState('');
  const [candidateMenuOpen, setCandidateMenuOpen] = useState(false);
  const [candidateQuery, setCandidateQuery] = useState('');
  const [draftType, setDraftType] = useState<EmailDraftType>('interview_invitation');
  const [tone, setTone] = useState<EmailTone>('professional');
  const [customNotes, setCustomNotes] = useState('');
  const [showContextInput, setShowContextInput] = useState(false);

  // Active editor state
  const [activeId, setActiveId] = useState<string | null>(null);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [editorMode, setEditorMode] = useState<'edit' | 'preview'>('edit');
  const [unsavedDraftMeta, setUnsavedDraftMeta] = useState<{
    candidate_id: string;
    candidate_name: string;
    candidate_email: string | null;
    job_title: string;
    draft_type: EmailDraftType;
    tone: EmailTone;
    optional_context: string | null;
  } | null>(null);
  const [persistenceWarning, setPersistenceWarning] = useState<string | null>(null);

  // Async action states
  const [generating, setGenerating] = useState(false);
  const [regeneratingTarget, setRegeneratingTarget] = useState<RegenTarget | null>(null);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [generationError, setGenerationError] = useState<{
    message: string;
    retryAction: () => void;
  } | null>(null);

  // Menus, panels, confirmations
  const [regenMenuOpen, setRegenMenuOpen] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmOverwrite, setConfirmOverwrite] = useState<{
    title: string;
    description: string;
    confirmLabel: string;
    onConfirm: () => void;
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState<'subject' | 'full' | null>(null);

  // Saved drafts filtering & sorting
  const [draftSearch, setDraftSearch] = useState('');
  const [filterTemplate, setFilterTemplate] = useState<EmailDraftType | 'all'>('all');
  const [filterCandidate, setFilterCandidate] = useState<string>('all');
  const [sortBy, setSortBy] = useState<'updated' | 'created'>('updated');

  const candidateComboboxRef = useRef<HTMLDivElement>(null);
  const regenMenuRef = useRef<HTMLDivElement>(null);
  const activeIdRef = useRef<string | null>(null);
  activeIdRef.current = activeId;

  const candidateById = useMemo(
    () => new Map(candidates.map((c) => [c.id, c])),
    [candidates]
  );

  const activeDraft = useMemo(
    () => (activeId ? drafts.find((d) => d.id === activeId) || null : null),
    [activeId, drafts]
  );

  const hasActiveDraft = Boolean(activeDraft || unsavedDraftMeta);

  // Saved baseline for dirty detection
  const savedBaseline = useMemo(() => {
    if (activeDraft) {
      return {
        subject: activeDraft.subject,
        body: activeDraft.body,
        tone: (activeDraft.tone || 'professional') as EmailTone,
        optional_context: activeDraft.optional_context || '',
      };
    }
    return null;
  }, [activeDraft]);

  const isDirty = useMemo(() => {
    if (activeDraft && savedBaseline) {
      return (
        subject !== savedBaseline.subject ||
        body !== savedBaseline.body ||
        tone !== savedBaseline.tone
      );
    }
    if (!activeDraft && unsavedDraftMeta) {
      return subject.trim().length > 0 || body.trim().length > 0;
    }
    return false;
  }, [activeDraft, savedBaseline, unsavedDraftMeta, subject, body, tone]);

  // Display metadata for active draft header
  const activeMeta = useMemo(() => {
    if (activeDraft) {
      const cand = candidateById.get(activeDraft.candidate_id);
      const email = activeDraft.candidate_email ?? cand?.email ?? null;
      return {
        candidate_id: activeDraft.candidate_id,
        candidate_name: activeDraft.candidate_name || cand?.name || 'Candidate',
        candidate_email: email,
        candidate_stage: activeDraft.candidate_stage || cand?.current_stage || null,
        job_title: activeDraft.job_title || cand?.job_title || 'Job Opening',
        draft_type: activeDraft.draft_type,
        tone: (activeDraft.tone || tone || 'professional') as EmailTone,
        status: 'draft' as const,
        version_history: activeDraft.version_history || [],
        created_at: activeDraft.created_at,
        updated_at: activeDraft.updated_at,
      };
    }
    if (unsavedDraftMeta) {
      return {
        ...unsavedDraftMeta,
        candidate_stage: candidateById.get(unsavedDraftMeta.candidate_id)?.current_stage || null,
        status: 'draft' as const,
        version_history: [] as EmailDraftVersion[],
        created_at: null,
        updated_at: null,
      };
    }
    return null;
  }, [activeDraft, unsavedDraftMeta, candidateById, tone]);

  const selectedToolbarCandidate = candidateById.get(candidateId) || null;

  const filteredToolbarCandidates = useMemo(() => {
    const q = candidateQuery.trim().toLowerCase();
    if (!q) return candidates;
    return candidates.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.job_title || '').toLowerCase().includes(q) ||
        (c.email || '').toLowerCase().includes(q)
    );
  }, [candidates, candidateQuery]);

  const filteredDrafts = useMemo(() => {
    const q = draftSearch.trim().toLowerCase();
    return [...drafts]
      .filter((d) => {
        if (filterTemplate !== 'all' && d.draft_type !== filterTemplate) return false;
        if (filterCandidate !== 'all' && d.candidate_id !== filterCandidate) return false;
        if (!q) return true;
        return (
          (d.candidate_name || '').toLowerCase().includes(q) ||
          d.subject.toLowerCase().includes(q) ||
          (d.job_title || '').toLowerCase().includes(q) ||
          d.body.toLowerCase().includes(q) ||
          EMAIL_DRAFT_TYPE_LABELS[d.draft_type].toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const aTime = new Date(sortBy === 'created' ? a.created_at : a.updated_at).getTime();
        const bTime = new Date(sortBy === 'created' ? b.created_at : b.updated_at).getTime();
        return bTime - aTime;
      });
  }, [drafts, draftSearch, filterTemplate, filterCandidate, sortBy]);

  // Unique candidates represented in saved drafts (plus loaded candidates)
  const filterCandidateOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const d of drafts) {
      map.set(d.candidate_id, d.candidate_name || candidateById.get(d.candidate_id)?.name || 'Candidate');
    }
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [drafts, candidateById]);

  const refreshGmailAndLogs = useCallback(async () => {
    setGmailLoading(true);
    try {
      const [statusData, logsData] = await Promise.all([
        apiFetch<GmailIntegrationStatus>('/api/integrations/gmail/status').catch(() => null),
        apiFetch<{ logs: EmailSendLog[]; migrationRequired?: boolean }>('/api/email-send-logs').catch(
          () => ({ logs: [] as EmailSendLog[], migrationRequired: false })
        ),
      ]);
      if (statusData) setGmailStatus(statusData);
      setSendLogs(Array.isArray(logsData?.logs) ? logsData.logs : []);
      setSendLogsMigrationRequired(Boolean(logsData?.migrationRequired));
    } finally {
      setGmailLoading(false);
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setGmailLoading(true);
    setLoadError(null);
    try {
      const [candsData, draftsData, statusData, logsData] = await Promise.all([
        apiFetch<Candidate[]>('/api/candidates'),
        apiFetch<{ drafts: EmailDraftRecord[]; migrationRequired?: boolean }>('/api/email-drafts'),
        apiFetch<GmailIntegrationStatus>('/api/integrations/gmail/status').catch(() => null),
        apiFetch<{ logs: EmailSendLog[]; migrationRequired?: boolean }>('/api/email-send-logs').catch(
          () => ({ logs: [] as EmailSendLog[], migrationRequired: false })
        ),
      ]);
      const nextCands = Array.isArray(candsData) ? candsData : [];
      const nextDrafts = Array.isArray(draftsData?.drafts) ? draftsData.drafts : [];
      setCandidates(nextCands);
      setDrafts(nextDrafts);
      setMigrationRequired(Boolean(draftsData?.migrationRequired));
      if (statusData) setGmailStatus(statusData);
      setSendLogs(Array.isArray(logsData?.logs) ? logsData.logs : []);
      setSendLogsMigrationRequired(Boolean(logsData?.migrationRequired));

      // Set default candidate only when empty (avoid refetch loop)
      if (nextCands.length > 0) {
        setCandidateId((prev) => prev || nextCands[0].id);
      }

      // Open latest draft automatically if nothing is currently selected
      if (!activeIdRef.current && nextDrafts.length > 0) {
        const first = nextDrafts[0];
        setActiveId(first.id);
        setSubject(first.subject);
        setBody(first.body);
        setDraftType(first.draft_type);
        setTone((first.tone as EmailTone) || 'professional');
        setCustomNotes(first.optional_context || '');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load candidates and saved drafts.';
      setLoadError(msg);
    } finally {
      setLoading(false);
      setGmailLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, refreshToken]);

  // Close popovers on outside click / Escape
  useEffect(() => {
    function handlePointerDown(e: MouseEvent) {
      if (
        candidateComboboxRef.current &&
        !candidateComboboxRef.current.contains(e.target as Node)
      ) {
        setCandidateMenuOpen(false);
      }
      if (regenMenuRef.current && !regenMenuRef.current.contains(e.target as Node)) {
        setRegenMenuOpen(false);
      }
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setCandidateMenuOpen(false);
        setRegenMenuOpen(false);
        setConfirmOverwrite(null);
        setSendModalOpen(false);
      }
    }
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  function applyDraftToEditor(d: EmailDraftRecord) {
    setActiveId(d.id);
    setUnsavedDraftMeta(null);
    setCandidateId(d.candidate_id);
    setDraftType(d.draft_type);
    setTone((d.tone as EmailTone) || 'professional');
    setCustomNotes(d.optional_context || '');
    setSubject(d.subject);
    setBody(d.body);
    setGenerationError(null);
    setLastSendResult(null);
    setConfirmDeleteId(null);
    setShowHistory(false);
  }

  function handleSelectDraft(d: EmailDraftRecord) {
    if (d.id === activeId) return;
    if (isDirty) {
      setConfirmOverwrite({
        title: 'Discard unsaved edits?',
        description:
          'You have unsaved changes in the current draft. Opening another draft will discard them.',
        confirmLabel: 'Discard & Open',
        onConfirm: () => {
          setConfirmOverwrite(null);
          applyDraftToEditor(d);
        },
      });
      return;
    }
    applyDraftToEditor(d);
  }

  async function executeGenerateNewDraft() {
    if (!candidateId) {
      notify('Select a candidate before generating a draft.', 'error');
      return;
    }
    setGenerating(true);
    setGenerationError(null);
    setPersistenceWarning(null);
    setRegenMenuOpen(false);
    try {
      const res = await apiFetch<GenerateDraftResponse>('/api/ai/workspace-email-draft', {
        method: 'POST',
        body: JSON.stringify({
          candidateId,
          type: draftType,
          tone,
          customNotes: customNotes.trim() || undefined,
        }),
      });
      const returned = res.draft;
      const cand = candidateById.get(candidateId);
      setSubject(returned.subject || '');
      setBody(returned.body || '');
      setEditorMode('edit');
      setShowHistory(false);
      if (res.persistenceWarning) {
        setPersistenceWarning(res.persistenceWarning);
      }

      if (res.persisted !== false && returned.id) {
        const record: EmailDraftRecord = {
          ...returned,
          draft_type: returned.draft_type || returned.type || draftType,
          tone: (returned.tone as EmailTone) || tone,
          optional_context: returned.optional_context ?? (customNotes.trim() || null),
          status: 'draft',
          version_history: returned.version_history || [],
          candidate_name: returned.candidate_name || cand?.name || 'Candidate',
          candidate_email: returned.candidate_email ?? cand?.email ?? null,
          candidate_stage: returned.candidate_stage || cand?.current_stage || null,
          job_title: returned.job_title || cand?.job_title || 'Job Opening',
        };
        setDrafts((prev) => [record, ...prev.filter((item) => item.id !== record.id)]);
        setActiveId(record.id);
        setUnsavedDraftMeta(null);
        notify('Email draft generated and saved.', 'success');
      } else {
        setActiveId(null);
        setUnsavedDraftMeta({
          candidate_id: candidateId,
          candidate_name: cand?.name || 'Candidate',
          candidate_email: cand?.email ?? null,
          job_title: cand?.job_title || 'Job Opening',
          draft_type: draftType,
          tone,
          optional_context: customNotes.trim() || null,
        });
        notify('Draft generated. Review and save once storage is available.', 'info');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to generate email draft.';
      setGenerationError({
        message: msg,
        retryAction: () => void executeGenerateNewDraft(),
      });
      notify(msg, 'error');
    } finally {
      setGenerating(false);
    }
  }

  function handleGenerateClick() {
    if (!candidateId || generating || regeneratingTarget) return;
    if (isDirty) {
      setConfirmOverwrite({
        title: 'Replace unsaved edits with a new draft?',
        description:
          'You have unsaved manual changes in the editor. Generating a new draft will replace the editor view (your previously saved version remains in Saved Drafts).',
        confirmLabel: 'Generate New Draft',
        onConfirm: () => {
          setConfirmOverwrite(null);
          void executeGenerateNewDraft();
        },
      });
      return;
    }
    void executeGenerateNewDraft();
  }

  async function executeRegenerate(target: RegenTarget) {
    const targetCandidateId = activeMeta?.candidate_id || candidateId;
    if (!targetCandidateId) {
      notify('Select a candidate first.', 'error');
      return;
    }
    setRegeneratingTarget(target);
    setRegenMenuOpen(false);
    setGenerationError(null);
    try {
      const res = await apiFetch<RegenerateDraftResponse>('/api/ai/regenerate-email-draft', {
        method: 'POST',
        body: JSON.stringify({
          candidateId: targetCandidateId,
          type: activeMeta?.draft_type || draftType,
          tone,
          target,
          customNotes: customNotes.trim() || undefined,
          currentSubject: subject,
          currentBody: body,
        }),
      });
      if (target === 'full' || target === 'subject') {
        setSubject(res.subject);
      }
      if (target === 'full' || target === 'body') {
        setBody(res.body);
      }
      setEditorMode('edit');
      notify(
        target === 'subject'
          ? 'Subject regenerated. Click Save Draft to keep the update.'
          : target === 'body'
          ? 'Body regenerated. Click Save Draft to keep the update.'
          : 'Complete email regenerated. Click Save Draft to keep the update.',
        'success'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to regenerate email draft.';
      setGenerationError({
        message: msg,
        retryAction: () => void executeRegenerate(target),
      });
      notify(msg, 'error');
    } finally {
      setRegeneratingTarget(null);
    }
  }

  function requestRegenerate(target: RegenTarget) {
    setRegenMenuOpen(false);
    const label =
      target === 'subject'
        ? 'subject line'
        : target === 'body'
        ? 'email body'
        : 'complete email';
    if (isDirty) {
      setConfirmOverwrite({
        title: `Overwrite unsaved edits in ${label}?`,
        description: `Regenerating the ${label} will replace your current unsaved text in the editor. Click Save Draft afterward to preserve the previous saved version in Version History.`,
        confirmLabel: `Regenerate ${target === 'full' ? 'Email' : target === 'subject' ? 'Subject' : 'Body'}`,
        onConfirm: () => {
          setConfirmOverwrite(null);
          void executeRegenerate(target);
        },
      });
      return;
    }
    void executeRegenerate(target);
  }

  async function handleSave() {
    if (!subject.trim() || !body.trim()) {
      notify('Subject and body cannot be empty.', 'error');
      return;
    }
    setSaving(true);
    try {
      if (activeId) {
        const updated = await apiFetch<EmailDraftRecord>(`/api/email-drafts/${activeId}`, {
          method: 'PUT',
          body: JSON.stringify({
            subject: subject.trim(),
            body: body.trim(),
            tone,
            optional_context: customNotes.trim() || null,
            version_reason: 'Manual save (previous version)',
          }),
        });
        setDrafts((prev) =>
          prev.map((d) =>
            d.id === activeId
              ? {
                  ...d,
                  ...updated,
                  tone: (updated.tone as EmailTone) || tone,
                  optional_context: updated.optional_context ?? (customNotes.trim() || null),
                  version_history: Array.isArray(updated.version_history)
                    ? updated.version_history
                    : d.version_history || [],
                  candidate_name: d.candidate_name,
                  candidate_email: d.candidate_email,
                  candidate_stage: d.candidate_stage,
                  job_title: d.job_title,
                }
              : d
          )
        );
        setSubject(updated.subject);
        setBody(updated.body);
        notify('Draft saved. Previous version preserved in Version History.', 'success');
      } else if (unsavedDraftMeta) {
        const created = await apiFetch<EmailDraftRecord>(
          `/api/candidates/${unsavedDraftMeta.candidate_id}/email-drafts`,
          {
            method: 'POST',
            body: JSON.stringify({
              type: unsavedDraftMeta.draft_type,
              tone,
              optional_context: customNotes.trim() || null,
              subject: subject.trim(),
              body: body.trim(),
            }),
          }
        );
        const hydrated: EmailDraftRecord = {
          ...created,
          tone: (created.tone as EmailTone) || tone,
          status: 'draft',
          version_history: Array.isArray(created.version_history) ? created.version_history : [],
          candidate_name: unsavedDraftMeta.candidate_name,
          candidate_email: unsavedDraftMeta.candidate_email,
          job_title: unsavedDraftMeta.job_title,
        };
        setDrafts((prev) => [hydrated, ...prev]);
        setActiveId(hydrated.id);
        setUnsavedDraftMeta(null);
        setPersistenceWarning(null);
        notify('Draft saved to workspace.', 'success');
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save draft.', 'error');
    } finally {
      setSaving(false);
    }
  }

  function handleCancelChanges() {
    if (savedBaseline) {
      setSubject(savedBaseline.subject);
      setBody(savedBaseline.body);
      setTone(savedBaseline.tone);
      setCustomNotes(savedBaseline.optional_context);
      notify('Unsaved changes reverted.', 'info');
    } else if (unsavedDraftMeta) {
      setUnsavedDraftMeta(null);
      setSubject('');
      setBody('');
    }
  }

  async function handleDelete(d: EmailDraftRecord) {
    setDeletingId(d.id);
    try {
      await apiFetch(`/api/email-drafts/${d.id}`, { method: 'DELETE' });
      const remaining = drafts.filter((x) => x.id !== d.id);
      setDrafts(remaining);
      setConfirmDeleteId(null);
      if (activeId === d.id) {
        if (remaining.length > 0) {
          applyDraftToEditor(remaining[0]);
        } else {
          setActiveId(null);
          setUnsavedDraftMeta(null);
          setSubject('');
          setBody('');
        }
      }
      notify('Draft deleted.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to delete draft.', 'error');
    } finally {
      setDeletingId(null);
    }
  }

  async function handleCopy(kind: 'subject' | 'full') {
    const text = kind === 'subject' ? subject : `Subject: ${subject}\n\n${body}`;
    if (!text.trim()) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(kind);
      notify(kind === 'subject' ? 'Subject copied.' : 'Complete email copied.', 'success');
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      notify('Could not access clipboard.', 'error');
    }
  }

  function handleDownloadTxt() {
    if (!subject.trim() && !body.trim()) return;
    const recipient = activeMeta?.candidate_email || 'Not on file';
    const templateLabel = activeMeta
      ? EMAIL_DRAFT_TYPE_LABELS[activeMeta.draft_type]
      : EMAIL_DRAFT_TYPE_LABELS[draftType];
    const toneLabel = EMAIL_TONE_LABELS[activeMeta?.tone || tone] || 'Professional';
    const content = [
      `Status: Draft (not sent automatically)`,
      `To: ${activeMeta?.candidate_name || 'Candidate'} <${recipient}>`,
      `Job: ${activeMeta?.job_title || 'Job Opening'}`,
      `Template: ${templateLabel}`,
      `Tone: ${toneLabel}`,
      `Subject: ${subject}`,
      '',
      body,
      '',
    ].join('\n');

    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `email-draft-${slugifyFilePart(activeMeta?.candidate_name || 'candidate')}-${slugifyFilePart(templateLabel)}.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    notify('Draft downloaded as TXT.', 'success');
  }

  function handleRestoreVersion(v: EmailDraftVersion) {
    setSubject(v.subject);
    setBody(v.body);
    if (v.tone) setTone(v.tone);
    setEditorMode('edit');
    setShowHistory(false);
    notify(`Restored version ${v.version} into editor. Click Save Draft to persist.`, 'info');
  }

  const verifiedRecipientEmail = isValidEmail(activeMeta?.candidate_email)
    ? activeMeta!.candidate_email!.trim()
    : null;

  const mailtoHref = verifiedRecipientEmail
    ? `mailto:${encodeURIComponent(verifiedRecipientEmail)}?subject=${encodeURIComponent(
        subject
      )}&body=${encodeURIComponent(body)}`
    : null;

  function openSendConfirmation(options?: { recipientOverride?: string; retry?: boolean }) {
    if (!activeDraft || !activeId) {
      notify('Save the draft before sending.', 'error');
      return;
    }
    if (isDirty) {
      notify('Save your latest edits before sending this email.', 'error');
      return;
    }
    if (!gmailStatus?.connected || !gmailStatus.connected_email) {
      notify('Connect your Gmail account first to send emails directly.', 'error');
      return;
    }
    setSendRecipient(options?.recipientOverride || verifiedRecipientEmail || '');
    setSendIsRetry(Boolean(options?.retry));
    const key =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `send-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    setSendIdempotencyKey(key);
    setSendModalOpen(true);
  }

  async function handleConfirmSend() {
    if (!activeId || !activeDraft || sendingEmail) return;
    const recipient = sendRecipient.trim();
    if (!isValidEmail(recipient)) {
      notify('Enter a valid recipient email address before sending.', 'error');
      return;
    }
    setSendingEmail(true);
    setLastSendResult(null);
    try {
      const res = await apiFetch<{
        status: 'sent';
        log: EmailSendLog;
        provider_message_id: string;
        notice: string;
      }>(`/api/email-drafts/${activeId}/send`, {
        method: 'POST',
        body: JSON.stringify({
          confirmed: true,
          recipientEmail: recipient,
          idempotencyKey: sendIdempotencyKey,
          retry: sendIsRetry,
        }),
      });
      setSendModalOpen(false);
      setLastSendResult({
        status: 'sent',
        message:
          res.notice ||
          'Accepted by Gmail for delivery. Acceptance does not guarantee delivery to the recipient inbox.',
        messageId: res.provider_message_id,
      });
      setSendLogs((prev) => [res.log, ...prev.filter((l) => l.id !== res.log.id)]);
      notify('Email accepted by Gmail for delivery.', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to send email.';
      const needsReconnect = /reconnect|expired|revoked|permission/i.test(msg);
      setLastSendResult({
        status: 'failed',
        message: msg,
        needsReconnect,
      });
      setSendModalOpen(false);
      notify(msg, 'error');
      void refreshGmailAndLogs();
    } finally {
      setSendingEmail(false);
    }
  }

  function handleRetryFromLog(log: EmailSendLog) {
    if (!log.email_draft_id) return;
    const targetDraft = drafts.find((d) => d.id === log.email_draft_id);
    if (!targetDraft) {
      notify('The original draft was deleted and cannot be retried directly.', 'error');
      return;
    }
    applyDraftToEditor(targetDraft);
    setWorkspaceTab('drafts');
    setLastSendResult(null);
    setSendRecipient(log.recipient_email);
    setSendIsRetry(true);
    const key =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `retry-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    setSendIdempotencyKey(key);
    if (gmailStatus?.connected) {
      setSendModalOpen(true);
    } else {
      notify('Reconnect your Gmail account to retry sending this draft.', 'info');
    }
  }

  const isBusyGenerating = generating || regeneratingTarget !== null;
  const canSendDirectly = Boolean(
    gmailStatus?.connected && activeDraft && !isDirty && !isBusyGenerating && !saving
  );

  return (
    <div className="space-y-5 max-w-[1440px] mx-auto">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#0F172A]">
            Communication & Email Drafts
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Generate, customize, version, and manage recruiter email drafts grounded in verified candidate and job data.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 self-start h-8 px-3 rounded-lg border border-[#E2E8F0] bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Persistent Disclaimer Distinguishing Unsent Drafts from Direct Sending */}
      <div
        role="note"
        className="flex items-start gap-2.5 rounded-xl border border-[#E0E7FF] bg-[#EEF2FF] px-4 py-2.5 text-xs text-[#312E81]"
      >
        <Info className="h-4 w-4 text-[#4F46E5] shrink-0 mt-0.5" />
        <span>
          <strong className="font-semibold">Explicit send required:</strong> Generating or saving a draft never sends an email automatically. Review every message carefully — send directly only through your connected Gmail account after confirmation, or use Copy, Download TXT, and Open Mail for unsent drafts.
        </span>
      </div>

      {/* Gmail Connection Status Panel */}
      <GmailConnectionPanel
        status={gmailStatus}
        loading={gmailLoading}
        onRefresh={refreshGmailAndLogs}
      />

      {/* Load Error Banner */}
      {loadError && (
        <div
          role="alert"
          className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-medium">Unable to load communication workspace</p>
              <p className="text-rose-700 mt-0.5">{loadError}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-1.5 self-start sm:self-center h-8 px-3 rounded-lg border border-rose-300 bg-white hover:bg-rose-100 text-rose-700 font-medium"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Retry
          </button>
        </div>
      )}

      {/* Migration Hint */}
      {(migrationRequired || persistenceWarning) && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900"
        >
          <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
          <span>
            {persistenceWarning ||
              'The email_drafts table is not available yet. Run Supabase migrations 0002–0004 to persist drafts, tone, context, and version history.'}
          </span>
        </div>
      )}

      {/* Workspace Tabs: Drafts & Composer vs Sent Emails */}
      <div
        role="tablist"
        aria-label="Communication workspace views"
        className="flex items-center gap-1 border-b border-[#E2E8F0]"
      >
        <button
          type="button"
          role="tab"
          aria-selected={workspaceTab === 'drafts'}
          onClick={() => setWorkspaceTab('drafts')}
          className={`px-4 py-2.5 text-xs font-medium border-b-2 transition-colors ${
            workspaceTab === 'drafts'
              ? 'border-[#4F46E5] text-[#4F46E5]'
              : 'border-transparent text-slate-600 hover:text-[#0F172A]'
          }`}
        >
          Drafts &amp; Composer ({drafts.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={workspaceTab === 'sent'}
          onClick={() => {
            setWorkspaceTab('sent');
            void refreshGmailAndLogs();
          }}
          className={`px-4 py-2.5 text-xs font-medium border-b-2 transition-colors ${
            workspaceTab === 'sent'
              ? 'border-[#4F46E5] text-[#4F46E5]'
              : 'border-transparent text-slate-600 hover:text-[#0F172A]'
          }`}
        >
          Sent Emails ({sendLogs.length})
        </button>
      </div>

      {workspaceTab === 'sent' ? (
        <SentEmailsPanel
          logs={sendLogs}
          loading={gmailLoading}
          migrationRequired={sendLogsMigrationRequired}
          canRetry={Boolean(gmailStatus?.connected)}
          onRetryDraft={handleRetryFromLog}
        />
      ) : (
        <>
      {/* Horizontal Generation Toolbar */}
      <section
        aria-label="Draft generation toolbar"
        className="rounded-xl border border-[#E2E8F0] bg-white p-4 space-y-3"
      >
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
          {/* Searchable Candidate Selector */}
          <div className="md:col-span-4 relative" ref={candidateComboboxRef}>
            <label
              htmlFor="comm-candidate-btn"
              className="block text-[11px] font-medium text-slate-600 mb-1"
            >
              Candidate
            </label>
            <button
              id="comm-candidate-btn"
              type="button"
              aria-haspopup="listbox"
              aria-expanded={candidateMenuOpen}
              disabled={loading || candidates.length === 0}
              onClick={() => setCandidateMenuOpen((v) => !v)}
              className="w-full h-9 px-3 rounded-lg border border-[#E2E8F0] bg-white hover:bg-slate-50 text-left flex items-center justify-between gap-2 text-xs text-[#0F172A] disabled:bg-slate-50 disabled:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5]"
            >
              <span className="truncate flex items-center gap-2 min-w-0">
                <User className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                {loading ? (
                  <span className="text-slate-400">Loading candidates...</span>
                ) : selectedToolbarCandidate ? (
                  <span className="truncate">
                    <span className="font-medium text-[#0F172A]">
                      {selectedToolbarCandidate.name}
                    </span>
                    <span className="text-slate-500">
                      {' '}
                      — {selectedToolbarCandidate.job_title || 'Job Opening'}
                    </span>
                  </span>
                ) : (
                  <span className="text-slate-400">
                    {candidates.length === 0 ? 'No candidates uploaded yet' : 'Select candidate...'}
                  </span>
                )}
              </span>
              <ChevronDown className="h-3.5 w-3.5 text-slate-400 shrink-0" />
            </button>

            {candidateMenuOpen && (
              <div
                role="listbox"
                aria-label="Candidates"
                className="absolute z-30 left-0 right-0 mt-1.5 rounded-xl border border-[#E2E8F0] bg-white shadow-lg overflow-hidden"
              >
                <div className="p-2 border-b border-[#F1F5F9]">
                  <div className="relative">
                    <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      autoFocus
                      value={candidateQuery}
                      onChange={(e) => setCandidateQuery(e.target.value)}
                      placeholder="Search name, role, or email..."
                      aria-label="Search candidates"
                      className="w-full h-8 pl-8 pr-2.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-xs text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#4F46E5]"
                    />
                  </div>
                </div>
                <div className="max-h-60 overflow-y-auto divide-y divide-[#F1F5F9]">
                  {filteredToolbarCandidates.length === 0 ? (
                    <div className="px-3 py-5 text-center text-xs text-slate-500">
                      No matching candidates found.
                    </div>
                  ) : (
                    filteredToolbarCandidates.map((c) => {
                      const active = c.id === candidateId;
                      return (
                        <button
                          key={c.id}
                          type="button"
                          role="option"
                          aria-selected={active}
                          onClick={() => {
                            setCandidateId(c.id);
                            setCandidateMenuOpen(false);
                            setCandidateQuery('');
                          }}
                          className={`w-full px-3 py-2 text-left text-xs transition-colors flex items-start justify-between gap-2 focus-visible:outline-none focus-visible:bg-[#EEF2FF] ${
                            active ? 'bg-[#EEF2FF]' : 'hover:bg-[#F8FAFC]'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="font-medium text-[#0F172A] truncate">{c.name}</div>
                            <div className="text-[11px] text-slate-500 truncate">
                              {c.job_title || 'Job Opening'}
                              {c.email ? ` · ${c.email}` : ' · No email on file'}
                            </div>
                          </div>
                          {active && <Check className="h-3.5 w-3.5 text-[#4F46E5] shrink-0 mt-0.5" />}
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Template Type */}
          <div className="md:col-span-3">
            <label
              htmlFor="comm-template-select"
              className="block text-[11px] font-medium text-slate-600 mb-1"
            >
              Template Type
            </label>
            <select
              id="comm-template-select"
              value={draftType}
              onChange={(e) => setDraftType(e.target.value as EmailDraftType)}
              className="w-full h-9 px-3 rounded-lg border border-[#E2E8F0] bg-white text-xs text-[#0F172A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5]"
            >
              {EMAIL_DRAFT_TYPE_ORDER.map((t) => (
                <option key={t} value={t}>
                  {EMAIL_DRAFT_TYPE_LABELS[t]}
                </option>
              ))}
            </select>
          </div>

          {/* Tone */}
          <div className="md:col-span-3">
            <label
              htmlFor="comm-tone-select"
              className="block text-[11px] font-medium text-slate-600 mb-1"
            >
              Tone
            </label>
            <select
              id="comm-tone-select"
              value={tone}
              onChange={(e) => setTone(e.target.value as EmailTone)}
              className="w-full h-9 px-3 rounded-lg border border-[#E2E8F0] bg-white text-xs text-[#0F172A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5]"
            >
              {PRIMARY_EMAIL_TONES.map((t) => (
                <option key={t} value={t}>
                  {EMAIL_TONE_LABELS[t]}
                </option>
              ))}
              {tone === 'executive' && (
                <option value="executive">{EMAIL_TONE_LABELS.executive}</option>
              )}
            </select>
          </div>

          {/* Generate Button */}
          <div className="md:col-span-2">
            <button
              type="button"
              disabled={!candidateId || isBusyGenerating || loading}
              onClick={handleGenerateClick}
              className="w-full inline-flex items-center justify-center gap-1.5 h-9 px-4 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white text-xs font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:ring-[#4F46E5]"
            >
              {generating ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              {generating ? 'Generating...' : 'Generate Draft'}
            </button>
          </div>
        </div>

        {/* Optional Context Toggle & Input */}
        <div className="pt-2 border-t border-[#F1F5F9]">
          <button
            type="button"
            onClick={() => setShowContextInput((v) => !v)}
            className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-600 hover:text-[#4F46E5] focus-visible:outline-none focus-visible:underline"
          >
            <ChevronDown
              className={`h-3.5 w-3.5 transition-transform ${showContextInput ? 'rotate-180' : ''}`}
            />
            {showContextInput ? 'Hide optional context' : 'Add optional context or notes'}
            {customNotes.trim() && !showContextInput && (
              <span className="text-[#4F46E5]">(Added)</span>
            )}
          </button>

          {showContextInput && (
            <div className="mt-2">
              <label htmlFor="comm-context-input" className="sr-only">
                Optional context for draft generation
              </label>
              <input
                id="comm-context-input"
                type="text"
                value={customNotes}
                onChange={(e) => setCustomNotes(e.target.value)}
                maxLength={1500}
                placeholder="e.g., Mention next-round technical discussion, recruiter availability, or team context (never invent compensation or unconfirmed dates)"
                className="w-full h-9 px-3 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-xs text-[#0F172A] placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#4F46E5]"
              />
            </div>
          )}
        </div>
      </section>

      {/* Main Split Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* LEFT: Saved Drafts Panel */}
        <aside
          aria-label="Saved email drafts"
          className="lg:col-span-4 rounded-xl border border-[#E2E8F0] bg-white overflow-hidden flex flex-col"
        >
          <div className="px-4 py-3 border-b border-[#F1F5F9] space-y-2.5">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold text-[#0F172A]">Saved Drafts</h2>
              <span className="text-[11px] font-mono tabular-nums text-slate-500">
                {filteredDrafts.length === drafts.length
                  ? `${drafts.length} saved`
                  : `${filteredDrafts.length} of ${drafts.length}`}
              </span>
            </div>

            {/* Search Saved Drafts */}
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={draftSearch}
                onChange={(e) => setDraftSearch(e.target.value)}
                placeholder="Search saved drafts..."
                aria-label="Search saved drafts"
                className="w-full h-8 pl-8 pr-7 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-xs text-[#0F172A] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#4F46E5]"
              />
              {draftSearch && (
                <button
                  type="button"
                  onClick={() => setDraftSearch('')}
                  aria-label="Clear search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {/* Filter & Sort Controls */}
            <div className="grid grid-cols-2 gap-2">
              <select
                value={filterTemplate}
                onChange={(e) => setFilterTemplate(e.target.value as EmailDraftType | 'all')}
                aria-label="Filter drafts by template"
                className="h-8 px-2 rounded-lg border border-[#E2E8F0] bg-white text-[11px] text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#4F46E5]"
              >
                <option value="all">All Templates</option>
                {EMAIL_DRAFT_TYPE_ORDER.map((t) => (
                  <option key={t} value={t}>
                    {EMAIL_DRAFT_TYPE_LABELS[t]}
                  </option>
                ))}
              </select>

              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as 'updated' | 'created')}
                aria-label="Sort saved drafts"
                className="h-8 px-2 rounded-lg border border-[#E2E8F0] bg-white text-[11px] text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#4F46E5]"
              >
                <option value="updated">Recent Updated</option>
                <option value="created">Newly Created</option>
              </select>
            </div>

            {filterCandidateOptions.length > 0 && (
              <select
                value={filterCandidate}
                onChange={(e) => setFilterCandidate(e.target.value)}
                aria-label="Filter drafts by candidate"
                className="w-full h-8 px-2 rounded-lg border border-[#E2E8F0] bg-white text-[11px] text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#4F46E5]"
              >
                <option value="all">All Candidates (History)</option>
                {filterCandidateOptions.map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            )}
          </div>

          {/* Draft List */}
          <div className="divide-y divide-[#F1F5F9] max-h-[600px] overflow-y-auto">
            {loading ? (
              <div className="p-4 space-y-3">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="space-y-2 animate-pulse">
                    <div className="h-3.5 w-2/3 bg-slate-200 rounded" />
                    <div className="h-3 w-full bg-slate-100 rounded" />
                    <div className="h-2.5 w-1/2 bg-slate-100 rounded" />
                  </div>
                ))}
              </div>
            ) : drafts.length === 0 ? (
              <div className="p-10 text-center">
                <Mail className="h-6 w-6 text-slate-300 mx-auto mb-2" />
                <p className="text-xs font-medium text-slate-700">No saved email drafts yet.</p>
                <p className="text-[11px] text-slate-500 mt-1">
                  Select a candidate and template above to create your first draft.
                </p>
              </div>
            ) : filteredDrafts.length === 0 ? (
              <div className="p-8 text-center space-y-2">
                <p className="text-xs font-medium text-slate-700">No drafts match your filters.</p>
                <button
                  type="button"
                  onClick={() => {
                    setDraftSearch('');
                    setFilterTemplate('all');
                    setFilterCandidate('all');
                  }}
                  className="text-[11px] font-medium text-[#4F46E5] hover:underline"
                >
                  Clear filters
                </button>
              </div>
            ) : (
              filteredDrafts.map((d) => {
                const isSelected = activeId === d.id;
                const isConfirmingDel = confirmDeleteId === d.id;
                return (
                  <div
                    key={d.id}
                    className={`px-4 py-3 transition-colors border-l-2 ${
                      isSelected
                        ? 'bg-[#EEF2FF]/70 border-l-[#4F46E5]'
                        : 'hover:bg-[#F8FAFC] border-l-transparent'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleSelectDraft(d)}
                      className="w-full text-left space-y-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5] rounded"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-xs font-semibold text-[#0F172A] truncate">
                          {d.candidate_name || 'Candidate'}
                        </span>
                        <span className="text-[10px] font-medium uppercase tracking-wide text-slate-500 shrink-0">
                          {d.status || 'Draft'}
                        </span>
                      </div>
                      <div className="text-xs text-slate-800 truncate">{d.subject}</div>
                      <div className="text-[11px] text-[#4F46E5] truncate">
                        {EMAIL_DRAFT_TYPE_LABELS[d.draft_type]}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {d.job_title || 'Job Opening'}
                      </div>
                      <div className="text-[10px] text-slate-400 tabular-nums pt-0.5 flex flex-wrap gap-x-2">
                        <span>Created {formatShortDate(d.created_at)}</span>
                        <span>Updated {formatShortDate(d.updated_at)}</span>
                      </div>
                    </button>

                    <div className="mt-2 flex items-center justify-end gap-2">
                      {isConfirmingDel ? (
                        <>
                          <span className="text-[10px] text-rose-600 font-medium">Delete?</span>
                          <button
                            type="button"
                            disabled={deletingId === d.id}
                            onClick={() => void handleDelete(d)}
                            className="text-[10px] font-medium text-rose-700 hover:underline disabled:opacity-50"
                          >
                            {deletingId === d.id ? 'Deleting...' : 'Confirm'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="text-[10px] text-slate-500 hover:text-slate-700"
                          >
                            Cancel
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          aria-label={`Delete draft for ${d.candidate_name || 'candidate'}`}
                          onClick={() => setConfirmDeleteId(d.id)}
                          className="text-slate-400 hover:text-rose-600 p-1 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </aside>

        {/* RIGHT: Email Editor & Preview Workspace */}
        <section
          aria-label="Email editor and preview"
          className="lg:col-span-8 rounded-xl border border-[#E2E8F0] bg-white overflow-hidden flex flex-col min-w-0"
        >
          {/* Inline Generation/Regeneration Error Banner */}
          {generationError && (
            <div
              role="alert"
              className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-3 bg-rose-50 border-b border-rose-200 text-xs text-rose-800"
            >
              <div className="flex items-start gap-2 min-w-0">
                <AlertCircle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
                <span className="break-words">{generationError.message}</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={generationError.retryAction}
                  disabled={isBusyGenerating}
                  className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md border border-rose-300 bg-white hover:bg-rose-100 text-rose-700 font-medium"
                >
                  <RefreshCw className="h-3 w-3" />
                  Retry
                </button>
                <button
                  type="button"
                  onClick={() => setGenerationError(null)}
                  aria-label="Dismiss error"
                  className="text-rose-500 hover:text-rose-700"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* Loading Skeleton during Generation */}
          {isBusyGenerating ? (
            <div className="p-6 space-y-5 animate-pulse" aria-live="polite" aria-busy="true">
              <div className="flex items-center gap-2 text-xs font-medium text-[#4F46E5]">
                <Loader2 className="h-4 w-4 animate-spin" />
                {regeneratingTarget === 'subject'
                  ? 'Regenerating subject line...'
                  : regeneratingTarget === 'body'
                  ? 'Regenerating email body...'
                  : 'Drafting personalized email from verified data...'}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 pb-4 border-b border-[#F1F5F9]">
                <div className="h-4 bg-slate-200 rounded w-3/4" />
                <div className="h-4 bg-slate-200 rounded w-5/6" />
                <div className="h-4 bg-slate-100 rounded w-2/3" />
              </div>
              <div className="h-9 bg-slate-100 rounded-lg w-full" />
              <div className="space-y-2.5">
                <div className="h-3.5 bg-slate-100 rounded w-11/12" />
                <div className="h-3.5 bg-slate-100 rounded w-full" />
                <div className="h-3.5 bg-slate-100 rounded w-4/5" />
                <div className="h-3.5 bg-slate-100 rounded w-5/6" />
                <div className="h-3.5 bg-slate-100 rounded w-2/3" />
              </div>
            </div>
          ) : !hasActiveDraft ? (
            <div className="p-14 text-center space-y-3">
              <div className="h-11 w-11 rounded-xl bg-[#EEF2FF] text-[#4F46E5] flex items-center justify-center mx-auto">
                <FileText className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-[#0F172A]">
                  {drafts.length === 0 ? 'Create your first email draft' : 'Select or generate a draft'}
                </h3>
                <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                  Choose a candidate, template type, and tone in the toolbar above to draft a message grounded in verified candidate and job information.
                </p>
              </div>
            </div>
          ) : (
            <>
              {/* Email Header Metadata */}
              <div className="px-5 py-4 border-b border-[#F1F5F9] bg-[#F8FAFC]/60 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-sm font-semibold text-[#0F172A]">
                        {activeMeta?.candidate_name || 'Candidate'}
                      </h2>
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md border border-[#E2E8F0] bg-white text-[10px] font-semibold uppercase tracking-wide text-slate-600">
                        Draft
                      </span>
                      {isDirty && (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-[10px] font-medium text-amber-800">
                          Unsaved changes
                        </span>
                      )}
                    </div>
                    <dl className="mt-2 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-5 gap-y-1.5 text-[11px]">
                      <div className="min-w-0">
                        <dt className="text-slate-400">Recipient</dt>
                        <dd className="text-slate-700 font-medium truncate">
                          {verifiedRecipientEmail ? (
                            verifiedRecipientEmail
                          ) : (
                            <span className="text-slate-400 font-normal">
                              No verified email on file
                            </span>
                          )}
                        </dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="text-slate-400">Job Opening</dt>
                        <dd className="text-slate-700 font-medium truncate">
                          {activeMeta?.job_title || 'Job Opening'}
                        </dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="text-slate-400">Template & Tone</dt>
                        <dd className="text-slate-700 font-medium truncate">
                          {activeMeta ? EMAIL_DRAFT_TYPE_LABELS[activeMeta.draft_type] : '—'} ·{' '}
                          {EMAIL_TONE_LABELS[activeMeta?.tone || tone] || 'Professional'}
                        </dd>
                      </div>
                    </dl>
                  </div>

                  {/* Edit / Preview Toggle */}
                  <div
                    role="tablist"
                    aria-label="Editor view mode"
                    className="inline-flex rounded-lg border border-[#E2E8F0] bg-white p-0.5 shrink-0"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={editorMode === 'edit'}
                      onClick={() => setEditorMode('edit')}
                      className={`inline-flex items-center gap-1 h-7 px-2.5 rounded-md text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5] ${
                        editorMode === 'edit'
                          ? 'bg-[#EEF2FF] text-[#4F46E5]'
                          : 'text-slate-600 hover:text-[#0F172A]'
                      }`}
                    >
                      <Edit3 className="h-3 w-3" />
                      Edit
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={editorMode === 'preview'}
                      onClick={() => setEditorMode('preview')}
                      className={`inline-flex items-center gap-1 h-7 px-2.5 rounded-md text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5] ${
                        editorMode === 'preview'
                          ? 'bg-[#EEF2FF] text-[#4F46E5]'
                          : 'text-slate-600 hover:text-[#0F172A]'
                      }`}
                    >
                      <Eye className="h-3 w-3" />
                      Preview
                    </button>
                  </div>
                </div>
              </div>

              {/* Last Direct Send Result Banner */}
              {lastSendResult && (
                <div
                  role={lastSendResult.status === 'failed' ? 'alert' : 'status'}
                  className={`px-5 py-3 border-b text-xs flex flex-wrap items-start justify-between gap-2 ${
                    lastSendResult.status === 'sent'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-rose-50 border-rose-200 text-rose-900'
                  }`}
                >
                  <div className="flex items-start gap-2 min-w-0">
                    {lastSendResult.status === 'sent' ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
                    ) : (
                      <AlertCircle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
                    )}
                    <div className="space-y-0.5">
                      <p className="font-medium">
                        {lastSendResult.status === 'sent'
                          ? 'Email accepted by Gmail'
                          : 'Email could not be sent'}
                      </p>
                      <p>{lastSendResult.message}</p>
                      {lastSendResult.messageId && (
                        <p className="font-mono text-[10px] text-emerald-800/80">
                          Message ID: {lastSendResult.messageId}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {lastSendResult.status === 'sent' && (
                      <button
                        type="button"
                        onClick={() => setWorkspaceTab('sent')}
                        className="text-[11px] font-medium underline"
                      >
                        View Sent Emails
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setLastSendResult(null)}
                      aria-label="Dismiss send status"
                      className="text-slate-500 hover:text-slate-800"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )}

              {/* Action Toolbar */}
              <div className="px-5 py-2.5 border-b border-[#F1F5F9] bg-white flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  {/* Save Draft */}
                  <button
                    type="button"
                    disabled={saving || !subject.trim() || !body.trim()}
                    onClick={() => void handleSave()}
                    className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white text-xs font-medium disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:ring-[#4F46E5]"
                  >
                    {saving ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Save className="h-3.5 w-3.5" />
                    )}
                    Save Draft
                  </button>

                  {/* Send Email via Connected Gmail */}
                  {gmailStatus?.connected && (
                    <button
                      type="button"
                      disabled={!canSendDirectly}
                      onClick={() => openSendConfirmation()}
                      title={
                        isDirty
                          ? 'Save your changes before sending'
                          : !activeDraft
                          ? 'Save this draft before sending'
                          : `Send via ${gmailStatus.connected_email}`
                      }
                      className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:ring-emerald-600"
                    >
                      <Send className="h-3.5 w-3.5" />
                      Send Email
                    </button>
                  )}

                  {/* Cancel Unsaved Changes */}
                  {isDirty && (
                    <button
                      type="button"
                      onClick={handleCancelChanges}
                      className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-[#E2E8F0] bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5]"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Cancel Changes
                    </button>
                  )}

                  {/* Regenerate Dropdown (Complete / Subject / Body) */}
                  <div className="relative" ref={regenMenuRef}>
                    <button
                      type="button"
                      aria-haspopup="menu"
                      aria-expanded={regenMenuOpen}
                      disabled={isBusyGenerating}
                      onClick={() => setRegenMenuOpen((v) => !v)}
                      className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-[#E2E8F0] bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5]"
                    >
                      <RefreshCw className="h-3.5 w-3.5 text-[#4F46E5]" />
                      Regenerate
                      <ChevronDown className="h-3 w-3 text-slate-400" />
                    </button>

                    {regenMenuOpen && (
                      <div
                        role="menu"
                        className="absolute z-20 left-0 mt-1.5 w-52 rounded-xl border border-[#E2E8F0] bg-white shadow-lg py-1"
                      >
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => requestRegenerate('full')}
                          className="w-full px-3 py-2 text-left text-xs text-slate-700 hover:bg-[#F8FAFC] hover:text-[#4F46E5]"
                        >
                          Regenerate Complete Email
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => requestRegenerate('subject')}
                          className="w-full px-3 py-2 text-left text-xs text-slate-700 hover:bg-[#F8FAFC] hover:text-[#4F46E5]"
                        >
                          Regenerate Subject Only
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => requestRegenerate('body')}
                          className="w-full px-3 py-2 text-left text-xs text-slate-700 hover:bg-[#F8FAFC] hover:text-[#4F46E5]"
                        >
                          Regenerate Body Only
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Version History Toggle */}
                  {activeDraft && (
                    <button
                      type="button"
                      onClick={() => setShowHistory((v) => !v)}
                      className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5] ${
                        showHistory
                          ? 'border-[#C7D2FE] bg-[#EEF2FF] text-[#4F46E5]'
                          : 'border-[#E2E8F0] bg-white hover:bg-slate-50 text-slate-700'
                      }`}
                    >
                      <History className="h-3.5 w-3.5" />
                      History ({activeDraft.version_history?.length || 0})
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleCopy('subject')}
                    disabled={!subject.trim()}
                    className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-[#E2E8F0] bg-white hover:bg-slate-50 text-[11px] font-medium text-slate-700 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5]"
                  >
                    {copiedKey === 'subject' ? (
                      <Check className="h-3 w-3 text-emerald-600" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    Copy Subject
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCopy('full')}
                    disabled={!subject.trim() && !body.trim()}
                    className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-[#E2E8F0] bg-white hover:bg-slate-50 text-[11px] font-medium text-slate-700 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5]"
                  >
                    {copiedKey === 'full' ? (
                      <Check className="h-3 w-3 text-emerald-600" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    Copy Email
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadTxt}
                    disabled={!subject.trim() && !body.trim()}
                    aria-label="Download draft as TXT"
                    className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-[#E2E8F0] bg-white hover:bg-slate-50 text-[11px] font-medium text-slate-700 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5]"
                  >
                    <Download className="h-3 w-3" />
                    TXT
                  </button>
                  {mailtoHref && (
                    <a
                      href={mailtoHref}
                      className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-[#C7D2FE] bg-[#EEF2FF] hover:bg-[#E0E7FF] text-[11px] font-medium text-[#4F46E5] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5]"
                    >
                      <ExternalLink className="h-3 w-3" />
                      Open Mail
                    </a>
                  )}
                  {activeDraft && (
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmOverwrite({
                          title: 'Delete this email draft?',
                          description:
                            'This will permanently remove the saved draft and its version history.',
                          confirmLabel: 'Delete Draft',
                          onConfirm: () => {
                            setConfirmOverwrite(null);
                            void handleDelete(activeDraft);
                          },
                        })
                      }
                      aria-label="Delete current draft"
                      className="inline-flex items-center justify-center h-8 w-8 rounded-lg border border-[#E2E8F0] bg-white hover:bg-rose-50 hover:border-rose-200 text-slate-500 hover:text-rose-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Version History Panel (collapsible) */}
              {showHistory && activeDraft && (
                <div className="px-5 py-3 border-b border-[#E2E8F0] bg-[#F8FAFC] space-y-2">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold text-[#0F172A]">Version History</h3>
                    <button
                      type="button"
                      onClick={() => setShowHistory(false)}
                      className="text-[11px] text-slate-500 hover:text-slate-700"
                    >
                      Close
                    </button>
                  </div>
                  {!activeDraft.version_history?.length ? (
                    <p className="text-xs text-slate-500">
                      No previous versions recorded yet. Saving edits preserves the prior snapshot automatically (requires migration 0004).
                    </p>
                  ) : (
                    <div className="space-y-2 max-h-52 overflow-y-auto pr-1">
                      {[...activeDraft.version_history].reverse().map((v, idx) => (
                        <div
                          key={`${v.version}-${v.saved_at}-${idx}`}
                          className="rounded-lg border border-[#E2E8F0] bg-white p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2 text-[11px]">
                              <span className="font-semibold text-[#0F172A]">v{v.version}</span>
                              <span className="text-slate-500">{v.reason}</span>
                              {v.tone && (
                                <span className="text-[#4F46E5]">
                                  {EMAIL_TONE_LABELS[v.tone] || v.tone}
                                </span>
                              )}
                              <span className="text-slate-400 tabular-nums">
                                {formatDateTime(v.saved_at)}
                              </span>
                            </div>
                            <div className="text-xs text-slate-700 font-medium truncate mt-0.5">
                              {v.subject}
                            </div>
                            <div className="text-[11px] text-slate-500 truncate">
                              {v.body.slice(0, 140)}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleRestoreVersion(v)}
                            className="inline-flex items-center gap-1 self-start sm:self-center h-7 px-2.5 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] hover:bg-[#EEF2FF] hover:text-[#4F46E5] text-[11px] font-medium text-slate-700 shrink-0"
                          >
                            <RotateCcw className="h-3 w-3" />
                            Restore
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Editor or Preview Body */}
              {editorMode === 'edit' ? (
                <div className="p-5 space-y-4">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label
                        htmlFor="comm-subject-input"
                        className="text-[11px] font-medium text-slate-600"
                      >
                        Subject
                      </label>
                      <span className="text-[10px] text-slate-400 tabular-nums">
                        {subject.length} / 300
                      </span>
                    </div>
                    <input
                      id="comm-subject-input"
                      type="text"
                      maxLength={300}
                      value={subject}
                      onChange={(e) => setSubject(e.target.value)}
                      placeholder="Enter email subject line..."
                      className="w-full h-10 px-3 rounded-lg border border-[#E2E8F0] text-sm font-medium text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#4F46E5]"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label
                        htmlFor="comm-body-textarea"
                        className="text-[11px] font-medium text-slate-600"
                      >
                        Email Body
                      </label>
                      <span className="text-[10px] text-slate-400 tabular-nums">
                        {body.trim() ? body.trim().split(/\s+/).length : 0} words
                      </span>
                    </div>
                    <textarea
                      id="comm-body-textarea"
                      rows={15}
                      maxLength={10000}
                      value={body}
                      onChange={(e) => setBody(e.target.value)}
                      placeholder="Draft content will appear here..."
                      className="w-full p-3.5 rounded-lg border border-[#E2E8F0] text-sm text-slate-800 leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#4F46E5] resize-y"
                    />
                  </div>
                </div>
              ) : (
                <div className="p-6 bg-[#F8FAFC]/50">
                  <div className="rounded-xl border border-[#E2E8F0] bg-white p-6 space-y-4">
                    <div className="border-b border-[#F1F5F9] pb-3 space-y-1 text-xs">
                      <div className="flex gap-2">
                        <span className="text-slate-400 w-16 shrink-0">To</span>
                        <span className="text-slate-700 font-medium">
                          {activeMeta?.candidate_name}
                          {verifiedRecipientEmail ? ` <${verifiedRecipientEmail}>` : ' (No verified email on file)'}
                        </span>
                      </div>
                      <div className="flex gap-2">
                        <span className="text-slate-400 w-16 shrink-0">Subject</span>
                        <span className="text-[#0F172A] font-semibold">
                          {subject || '(Empty subject)'}
                        </span>
                      </div>
                    </div>
                    <div className="text-sm text-slate-800 leading-relaxed whitespace-pre-wrap">
                      {body || '(Empty message body)'}
                    </div>
                  </div>
                </div>
              )}

              {/* Footer Metadata */}
              {activeDraft && (
                <div className="px-5 py-2.5 border-t border-[#F1F5F9] bg-[#F8FAFC] flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 tabular-nums">
                  <span>Created {formatDateTime(activeDraft.created_at)}</span>
                  <span>Last updated {formatDateTime(activeDraft.updated_at)}</span>
                </div>
              )}
            </>
          )}
        </section>
      </div>
        </>
      )}

      {/* Explicit Send Email Confirmation Dialog */}
      {sendModalOpen && activeDraft && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="comm-send-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 backdrop-blur-[1px] p-4"
        >
          <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-xl border border-[#E2E8F0] bg-white shadow-xl p-5 space-y-4">
            <div className="space-y-1">
              <h3 id="comm-send-title" className="text-sm font-semibold text-[#0F172A]">
                Confirm Sending External Email
              </h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                This email will be sent externally through your connected Gmail account. Review every detail carefully before confirming.
              </p>
            </div>

            <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 space-y-3 text-xs">
              <div>
                <div className="text-[11px] text-slate-500">From (Connected Gmail Account)</div>
                <div className="font-semibold text-[#0F172A] mt-0.5">
                  {gmailStatus?.connected_email || '—'}
                </div>
              </div>

              <div>
                <label
                  htmlFor="comm-send-recipient"
                  className="block text-[11px] text-slate-500 mb-1"
                >
                  To (Recipient Email Address)
                </label>
                <input
                  id="comm-send-recipient"
                  type="email"
                  value={sendRecipient}
                  onChange={(e) => setSendRecipient(e.target.value)}
                  placeholder="candidate@example.com"
                  className="w-full h-9 px-3 rounded-lg border border-[#E2E8F0] bg-white text-xs text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#4F46E5]"
                />
                {!verifiedRecipientEmail && (
                  <p className="text-[11px] text-amber-700 mt-1">
                    No verified email is stored on this candidate profile. Verify the address carefully before sending.
                  </p>
                )}
              </div>

              <div>
                <div className="text-[11px] text-slate-500">Subject</div>
                <div className="font-medium text-[#0F172A] mt-0.5 break-words">
                  {activeDraft.subject}
                </div>
              </div>
            </div>

            <p className="text-[11px] text-slate-500 leading-relaxed">
              Gmail API acceptance confirms your message was queued by Gmail; it does not guarantee delivery to the recipient&apos;s inbox.
            </p>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#F1F5F9]">
              <button
                type="button"
                disabled={sendingEmail}
                onClick={() => setSendModalOpen(false)}
                className="h-8 px-3 rounded-lg border border-[#E2E8F0] bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={sendingEmail || !isValidEmail(sendRecipient)}
                onClick={() => void handleConfirmSend()}
                className="inline-flex items-center gap-1.5 h-8 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium disabled:opacity-50"
              >
                {sendingEmail ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                {sendingEmail ? 'Sending...' : 'Confirm & Send Email'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Modal (Overwrite / Discard / Delete) */}
      {confirmOverwrite && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="comm-confirm-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-[1px] p-4"
        >
          <div className="w-full max-w-md rounded-xl border border-[#E2E8F0] bg-white shadow-xl p-5 space-y-4">
            <div className="space-y-1.5">
              <h3 id="comm-confirm-title" className="text-sm font-semibold text-[#0F172A]">
                {confirmOverwrite.title}
              </h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                {confirmOverwrite.description}
              </p>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#F1F5F9]">
              <button
                type="button"
                onClick={() => setConfirmOverwrite(null)}
                className="h-8 px-3 rounded-lg border border-[#E2E8F0] bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
              >
                Keep Editing
              </button>
              <button
                type="button"
                onClick={confirmOverwrite.onConfirm}
                className={`h-8 px-3.5 rounded-lg text-xs font-medium text-white ${
                  confirmOverwrite.confirmLabel.toLowerCase().includes('delete')
                    ? 'bg-rose-600 hover:bg-rose-700'
                    : 'bg-[#4F46E5] hover:bg-[#4338CA]'
                }`}
              >
                {confirmOverwrite.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
