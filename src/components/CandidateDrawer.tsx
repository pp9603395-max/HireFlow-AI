import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  GitCompare,
  Loader2,
  Mail,
  MessageSquare,
  Plus,
  RefreshCw,
  Save,
  Search,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { apiFetch, formatRelativeDate, safeExternalUrl } from '../lib/api';
import type {
  Candidate,
  EmailDraft,
  EmailDraftRecord,
  EmailDraftType,
  InterviewQuestion,
  InterviewQuestionSet,
  QuestionDifficulty,
  RecruitmentStage,
} from '../types';
import { RecommendationBadge } from './RecommendationBadge';
import { useToast } from './Toast';

const STAGES: RecruitmentStage[] = [
  'Uploaded',
  'Analyzed',
  'Shortlisted',
  'Interview Scheduled',
  'Interview Completed',
  'Selected',
  'Rejected',
];

const EMAIL_TYPE_META: Record<
  EmailDraftType,
  { label: string; shortLabel: string; iconColor: string }
> = {
  interview_invitation: {
    label: 'Interview Invitation',
    shortLabel: 'Interview Invite',
    iconColor: 'text-[#1D4ED8]',
  },
  shortlist_confirmation: {
    label: 'Shortlist Confirmation',
    shortLabel: 'Shortlist Confirm',
    iconColor: 'text-[#4F46E5]',
  },
  outreach: {
    label: 'Initial Outreach',
    shortLabel: 'Outreach',
    iconColor: 'text-[#065F46]',
  },
  follow_up: {
    label: 'Follow-Up',
    shortLabel: 'Follow-Up',
    iconColor: 'text-[#0284C7]',
  },
  interview_reminder: {
    label: 'Interview Reminder',
    shortLabel: 'Reminder',
    iconColor: 'text-[#7C3AED]',
  },
  selection: {
    label: 'Selection Notice',
    shortLabel: 'Selected',
    iconColor: 'text-[#047857]',
  },
  offer: {
    label: 'Offer Draft',
    shortLabel: 'Offer',
    iconColor: 'text-[#0F766E]',
  },
  rejection: {
    label: 'Rejection',
    shortLabel: 'Rejection',
    iconColor: 'text-[#991B1B]',
  },
};

const DIFFICULTY_STYLES: Record<QuestionDifficulty, string> = {
  Beginner: 'bg-[#ECFDF5] text-[#065F46] border-[#A7F3D0]',
  Intermediate: 'bg-[#EEF2FF] text-[#4F46E5] border-[#C7D2FE]',
  Advanced: 'bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]',
};

interface CandidateDrawerProps {
  candidateId: string | null;
  onClose: () => void;
  onUpdated?: () => void;
  onChanged?: () => void;
  onToggleCompare?: (id: string) => void;
  isSelectedForCompare?: boolean;
}

export function CandidateDrawer({
  candidateId,
  onClose,
  onUpdated,
  onChanged,
  onToggleCompare,
  isSelectedForCompare = false,
}: CandidateDrawerProps) {
  const triggerUpdated = () => {
    onUpdated?.();
    onChanged?.();
  };
  const { notify } = useToast();
  const [candidate, setCandidate] = useState<Candidate | null>(null);
  const [loading, setLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<'overview' | 'breakdown' | 'ai' | 'activity'>('overview');

  const [noteInput, setNoteInput] = useState('');
  const [savingNote, setSavingNote] = useState(false);
  const [updatingStage, setUpdatingStage] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Interview question sets state
  const [questionSets, setQuestionSets] = useState<InterviewQuestionSet[]>([]);
  const [activeQuestionSetId, setActiveQuestionSetId] = useState<string | null>(null);
  const [questions, setQuestions] = useState<InterviewQuestion[] | null>(null);
  const [questionDifficultyFilter, setQuestionDifficultyFilter] = useState<'All' | QuestionDifficulty>('All');
  const [loadingQuestions, setLoadingQuestions] = useState(false);
  const [savingQuestions, setSavingQuestions] = useState(false);
  const [questionPersistenceWarning, setQuestionPersistenceWarning] = useState<string | null>(null);

  // Email drafts state
  const [savedDrafts, setSavedDrafts] = useState<EmailDraftRecord[]>([]);
  const [emailDraft, setEmailDraft] = useState<EmailDraft | null>(null);
  const [loadingEmail, setLoadingEmail] = useState<EmailDraftType | null>(null);
  const [savingDraft, setSavingDraft] = useState(false);
  const [confirmDeleteDraftId, setConfirmDeleteDraftId] = useState<string | null>(null);
  const [emailPersistenceWarning, setEmailPersistenceWarning] = useState<string | null>(null);

  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    if (!candidateId) {
      setCandidate(null);
      setQuestionSets([]);
      setActiveQuestionSetId(null);
      setQuestions(null);
      setQuestionDifficultyFilter('All');
      setQuestionPersistenceWarning(null);
      setSavedDrafts([]);
      setEmailDraft(null);
      setConfirmDeleteDraftId(null);
      setEmailPersistenceWarning(null);
      setConfirmDelete(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setActiveTab('overview');
    setQuestionSets([]);
    setActiveQuestionSetId(null);
    setQuestions(null);
    setQuestionDifficultyFilter('All');
    setQuestionPersistenceWarning(null);
    setSavedDrafts([]);
    setEmailDraft(null);
    setConfirmDeleteDraftId(null);
    setEmailPersistenceWarning(null);
    setConfirmDelete(false);

    Promise.all([
      apiFetch<Candidate>(`/api/candidates/${candidateId}`),
      apiFetch<{ sets: InterviewQuestionSet[]; migrationRequired?: boolean }>(
        `/api/candidates/${candidateId}/interview-questions`
      ).catch(() => ({ sets: [] as InterviewQuestionSet[], migrationRequired: false })),
      apiFetch<{ drafts: EmailDraftRecord[]; migrationRequired?: boolean }>(
        `/api/candidates/${candidateId}/email-drafts`
      ).catch(() => ({ drafts: [] as EmailDraftRecord[], migrationRequired: false })),
    ])
      .then(([candData, qRes, dRes]) => {
        if (cancelled) return;
        setCandidate(candData);

        setQuestionSets(qRes.sets || []);
        if (qRes.sets && qRes.sets.length > 0) {
          setActiveQuestionSetId(qRes.sets[0].id);
          setQuestions(qRes.sets[0].questions);
        }
        if (qRes.migrationRequired) {
          setQuestionPersistenceWarning(
            'Run supabase/migrations/0002_persistent_ai_artifacts.sql in Supabase to save interview question sets permanently.'
          );
        }

        setSavedDrafts(dRes.drafts || []);
        if (dRes.drafts && dRes.drafts.length > 0) {
          const latest = dRes.drafts[0];
          setEmailDraft({
            id: latest.id,
            type: latest.draft_type,
            subject: latest.subject,
            body: latest.body,
            created_at: latest.created_at,
            updated_at: latest.updated_at,
          });
        }
        if (dRes.migrationRequired) {
          setEmailPersistenceWarning(
            'Run supabase/migrations/0002_persistent_ai_artifacts.sql in Supabase to save email drafts permanently.'
          );
        }
      })
      .catch((err) => {
        if (!cancelled) {
          notify(err instanceof Error ? err.message : 'Failed to load candidate.', 'error');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [candidateId, notify]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && candidateId) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [candidateId, onClose]);

  async function refreshCandidate() {
    if (!candidateId) return;
    const data = await apiFetch<Candidate>(`/api/candidates/${candidateId}`);
    setCandidate(data);
    triggerUpdated();
  }

  async function handleStageChange(nextStage: RecruitmentStage, note?: string) {
    if (!candidate) return;
    setUpdatingStage(true);
    try {
      await apiFetch(`/api/candidates/${candidate.id}/status`, {
        method: 'PUT',
        body: JSON.stringify({ status: nextStage, notes: note }),
      });
      await refreshCandidate();
      notify(`Moved ${candidate.name} to ${nextStage}.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update stage.', 'error');
    } finally {
      setUpdatingStage(false);
    }
  }

  async function handleShortlist() {
    if (!candidate) return;
    setUpdatingStage(true);
    try {
      await apiFetch(`/api/candidates/${candidate.id}/shortlist`, {
        method: 'POST',
        body: JSON.stringify({ notes: 'Shortlisted from candidate detail drawer' }),
      });
      await refreshCandidate();
      notify(`${candidate.name} added to Shortlist.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to shortlist candidate.', 'error');
    } finally {
      setUpdatingStage(false);
    }
  }

  async function handleFlagFurtherReview() {
    if (!candidate) return;
    setUpdatingStage(true);
    try {
      await apiFetch(`/api/candidates/${candidate.id}/notes`, {
        method: 'POST',
        body: JSON.stringify({
          note: '[Further Review] Flagged for deeper recruiter evaluation before next stage decision.',
        }),
      });
      if (candidate.current_stage === 'Uploaded') {
        await apiFetch(`/api/candidates/${candidate.id}/status`, {
          method: 'PUT',
          body: JSON.stringify({
            status: 'Analyzed',
            notes: 'Flagged for further review',
          }),
        });
      }
      await refreshCandidate();
      setActiveTab('activity');
      notify(`${candidate.name} flagged for further review.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to flag candidate.', 'error');
    } finally {
      setUpdatingStage(false);
    }
  }

  async function handleAddNote() {
    if (!candidate || !noteInput.trim()) return;
    setSavingNote(true);
    try {
      await apiFetch(`/api/candidates/${candidate.id}/notes`, {
        method: 'POST',
        body: JSON.stringify({ note: noteInput.trim() }),
      });
      setNoteInput('');
      await refreshCandidate();
      notify('Note saved.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save note.', 'error');
    } finally {
      setSavingNote(false);
    }
  }

  async function handleRetryAnalysis() {
    if (!candidate) return;
    setRetrying(true);
    try {
      await apiFetch(`/api/resumes/${candidate.id}/retry`, { method: 'POST' });
      await refreshCandidate();
      notify(`Analysis completed for ${candidate.name}.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Retry failed.', 'error');
    } finally {
      setRetrying(false);
    }
  }

  async function handleDelete() {
    if (!candidate) return;
    setDeleting(true);
    try {
      const res = await apiFetch<{ deleted: boolean; storage_warning?: string | null }>(
        `/api/candidates/${candidate.id}`,
        { method: 'DELETE' }
      );
      if (res.storage_warning) {
        notify(`Removed ${candidate.name}, with warning: ${res.storage_warning}`, 'error');
      } else {
        notify(`Removed ${candidate.name} and deleted resume file.`, 'success');
      }
      triggerUpdated();
      onClose();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to delete candidate.', 'error');
    } finally {
      setDeleting(false);
    }
  }

  async function handleGenerateQuestions() {
    if (!candidate) return;
    setActiveTab('ai');
    setLoadingQuestions(true);
    setQuestionPersistenceWarning(null);
    try {
      const res = await apiFetch<{
        questions: InterviewQuestion[];
        questionSet?: InterviewQuestionSet | null;
        persisted?: boolean;
        persistenceWarning?: string | null;
      }>('/api/ai/interview-questions', {
        method: 'POST',
        body: JSON.stringify({ candidateId: candidate.id }),
      });
      setQuestions(res.questions);
      if (res.questionSet) {
        setQuestionSets((prev) => [res.questionSet!, ...prev]);
        setActiveQuestionSetId(res.questionSet.id);
      } else {
        setActiveQuestionSetId(null);
      }
      if (res.persistenceWarning) {
        setQuestionPersistenceWarning(res.persistenceWarning);
      } else if (res.persisted) {
        notify('Generated and saved interview questions.', 'success');
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to generate interview questions.', 'error');
    } finally {
      setLoadingQuestions(false);
    }
  }

  async function handleSaveQuestionSetManually() {
    if (!candidate || !questions || questions.length === 0) return;
    setSavingQuestions(true);
    try {
      const saved = await apiFetch<InterviewQuestionSet>(
        `/api/candidates/${candidate.id}/interview-questions`,
        {
          method: 'POST',
          body: JSON.stringify({ questions }),
        }
      );
      setQuestionSets((prev) => [saved, ...prev]);
      setActiveQuestionSetId(saved.id);
      setQuestionPersistenceWarning(null);
      notify('Interview question set saved to candidate record.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not save question set.', 'error');
    } finally {
      setSavingQuestions(false);
    }
  }

  async function handleGenerateEmail(type: EmailDraftType) {
    if (!candidate) return;
    setActiveTab('ai');
    setLoadingEmail(type);
    setEmailPersistenceWarning(null);
    try {
      const res = await apiFetch<{
        draft: EmailDraft;
        persisted?: boolean;
        persistenceWarning?: string | null;
      }>('/api/ai/generate-email', {
        method: 'POST',
        body: JSON.stringify({ candidateId: candidate.id, type }),
      });
      setEmailDraft(res.draft);
      if (res.persisted && res.draft.id) {
        const record: EmailDraftRecord = {
          id: res.draft.id,
          candidate_id: candidate.id,
          job_id: candidate.job_id,
          recruiter_id: candidate.recruiter_id,
          draft_type: res.draft.type,
          subject: res.draft.subject,
          body: res.draft.body,
          created_at: res.draft.created_at || new Date().toISOString(),
          updated_at: res.draft.updated_at || new Date().toISOString(),
        };
        setSavedDrafts((prev) => [record, ...prev.filter((d) => d.id !== record.id)]);
        notify(`${EMAIL_TYPE_META[type].label} draft generated and saved.`, 'success');
      }
      if (res.persistenceWarning) {
        setEmailPersistenceWarning(res.persistenceWarning);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to generate email draft.', 'error');
    } finally {
      setLoadingEmail(null);
    }
  }

  async function handleSaveEmailDraft() {
    if (!candidate || !emailDraft) return;
    if (!emailDraft.subject.trim() || !emailDraft.body.trim()) {
      notify('Subject and body cannot be empty.', 'error');
      return;
    }
    setSavingDraft(true);
    try {
      if (emailDraft.id) {
        const updated = await apiFetch<EmailDraftRecord>(`/api/email-drafts/${emailDraft.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            subject: emailDraft.subject.trim(),
            body: emailDraft.body.trim(),
          }),
        });
        setSavedDrafts((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
        setEmailDraft({
          ...emailDraft,
          subject: updated.subject,
          body: updated.body,
          updated_at: updated.updated_at,
        });
        notify('Saved changes to email draft.', 'success');
      } else {
        const created = await apiFetch<EmailDraftRecord>(
          `/api/candidates/${candidate.id}/email-drafts`,
          {
            method: 'POST',
            body: JSON.stringify({
              type: emailDraft.type,
              subject: emailDraft.subject.trim(),
              body: emailDraft.body.trim(),
            }),
          }
        );
        setSavedDrafts((prev) => [created, ...prev]);
        setEmailDraft({
          id: created.id,
          type: created.draft_type,
          subject: created.subject,
          body: created.body,
          created_at: created.created_at,
          updated_at: created.updated_at,
        });
        setEmailPersistenceWarning(null);
        notify('Saved email draft.', 'success');
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save email draft.', 'error');
    } finally {
      setSavingDraft(false);
    }
  }

  async function handleDeleteDraft(draftId: string) {
    try {
      await apiFetch(`/api/email-drafts/${draftId}`, { method: 'DELETE' });
      const remaining = savedDrafts.filter((d) => d.id !== draftId);
      setSavedDrafts(remaining);
      setConfirmDeleteDraftId(null);
      if (emailDraft?.id === draftId) {
        if (remaining.length > 0) {
          setEmailDraft({
            id: remaining[0].id,
            type: remaining[0].draft_type,
            subject: remaining[0].subject,
            body: remaining[0].body,
            created_at: remaining[0].created_at,
            updated_at: remaining[0].updated_at,
          });
        } else {
          setEmailDraft(null);
        }
      }
      notify('Deleted email draft.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to delete draft.', 'error');
    }
  }

  async function copyText(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      notify('Could not copy to clipboard.', 'error');
    }
  }

  const filteredQuestions = useMemo(() => {
    if (!questions) return [];
    if (questionDifficultyFilter === 'All') return questions;
    return questions.filter((q) => q.difficulty === questionDifficultyFilter);
  }, [questions, questionDifficultyFilter]);

  const analysis = candidate?.latest_analysis;
  const extracted = candidate?.extracted_data;
  const resumeUrl = safeExternalUrl(candidate?.signed_resume_url);

  const hasSkillsLists =
    Boolean(extracted?.technical_skills?.length) ||
    Boolean(extracted?.programming_languages?.length) ||
    Boolean(extracted?.frameworks_and_tools?.length);

  return (
    <AnimatePresence>
      {candidateId && (
        <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={onClose}
            className="fixed inset-0 bg-slate-900/35"
          />

          <motion.div
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
            className="relative z-10 flex h-full w-full max-w-2xl flex-col bg-[#FFFFFF] border-l border-[#E2E8F0] shadow-xl"
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-4 px-6 py-4 border-b border-[#E2E8F0] shrink-0">
              <div className="min-w-0 flex-1">
                {loading || !candidate ? (
                  <div className="space-y-2">
                    <div className="h-6 w-48 rounded bg-[#F1F5F9] animate-pulse" />
                    <div className="h-4 w-64 rounded bg-[#F1F5F9] animate-pulse" />
                  </div>
                ) : (
                  <>
                    <div className="flex items-center flex-wrap gap-2">
                      <h2 className="text-lg font-semibold text-[#0F172A] truncate">
                        {candidate.name}
                      </h2>
                      {analysis && (
                        <RecommendationBadge recommendation={analysis.recommendation} compact />
                      )}
                      {candidate.is_sample && (
                        <span className="text-[11px] font-semibold text-[#4F46E5] bg-[#EEF2FF] px-1.5 py-0.5 rounded">
                          DEMO
                        </span>
                      )}
                    </div>
                    <div className="mt-1 flex items-center flex-wrap gap-x-2 gap-y-0.5 text-xs text-slate-500">
                      <span>{candidate.job_title || 'Job Opening'}</span>
                      <span aria-hidden="true">·</span>
                      <span>{candidate.email || 'Email not specified'}</span>
                      {candidate.phone && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">{candidate.phone}</span>
                        </>
                      )}
                      {extracted?.location && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{extracted.location}</span>
                        </>
                      )}
                    </div>
                  </>
                )}
              </div>

              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-[#F1F5F9]"
                aria-label="Close candidate details"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Action Bar */}
            {candidate && !loading && (
              <div className="px-6 py-3 bg-[#F8FAFC] border-b border-[#E2E8F0] flex flex-wrap items-center gap-2 shrink-0">
                {candidate.current_stage !== 'Shortlisted' && (
                  <button
                    type="button"
                    disabled={updatingStage}
                    onClick={() => void handleShortlist()}
                    className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white text-xs font-medium transition-colors disabled:opacity-60 whitespace-nowrap"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Shortlist
                  </button>
                )}

                <button
                  type="button"
                  disabled={updatingStage}
                  onClick={() => void handleFlagFurtherReview()}
                  className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] hover:bg-[#FEF3C7] text-xs font-medium text-[#92400E] transition-colors disabled:opacity-60 whitespace-nowrap"
                >
                  <Search className="h-3.5 w-3.5" />
                  Further Review
                </button>

                <select
                  value={candidate.current_stage}
                  disabled={updatingStage}
                  onChange={(e) => void handleStageChange(e.target.value as RecruitmentStage)}
                  aria-label="Change recruitment stage"
                  className="h-8 px-2.5 rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] text-xs font-medium text-[#0F172A]"
                >
                  {STAGES.map((s) => (
                    <option key={s} value={s}>
                      Stage: {s}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={() => onToggleCompare?.(candidate.id)}
                  className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${
                    isSelectedForCompare
                      ? 'border-[#4F46E5] bg-[#EEF2FF] text-[#4F46E5]'
                      : 'border-[#E2E8F0] bg-[#FFFFFF] text-slate-700 hover:bg-[#F1F5F9]'
                  }`}
                >
                  <GitCompare className="h-3.5 w-3.5" />
                  {isSelectedForCompare ? 'In Comparison' : 'Compare'}
                </button>

                {resumeUrl && (
                  <a
                    href={resumeUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] text-xs font-medium text-slate-700 hover:bg-[#F1F5F9] whitespace-nowrap"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Original Resume
                  </a>
                )}

                <div className="ml-auto">
                  {!confirmDelete ? (
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(true)}
                      className="inline-flex items-center gap-1 h-8 px-2 rounded-lg text-xs text-slate-500 hover:text-[#991B1B] hover:bg-[#FEF2F2]"
                      aria-label="Delete candidate"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  ) : (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={deleting}
                        onClick={() => void handleDelete()}
                        className="h-7 px-2.5 rounded-md bg-[#991B1B] text-white text-xs font-medium"
                      >
                        {deleting ? 'Deleting...' : 'Confirm delete'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(false)}
                        className="h-7 px-2 rounded-md text-xs text-slate-600 hover:bg-[#F1F5F9]"
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Tabs */}
            {candidate && !loading && (
              <div className="px-6 border-b border-[#E2E8F0] flex items-center gap-5 overflow-x-auto shrink-0">
                {(
                  [
                    { id: 'overview', label: 'Overview' },
                    { id: 'breakdown', label: 'Score Breakdown' },
                    { id: 'ai', label: 'AI Assistance' },
                    {
                      id: 'activity',
                      label: `Notes & History (${candidate.recruiter_notes?.length || 0})`,
                    },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setActiveTab(t.id)}
                    className={`py-3 text-xs font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                      activeTab === t.id
                        ? 'border-[#4F46E5] text-[#4F46E5]'
                        : 'border-transparent text-slate-500 hover:text-[#0F172A]'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            )}

            {/* Body */}
            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
              {loading && (
                <div className="space-y-4">
                  <div className="h-24 rounded-lg bg-[#F1F5F9] animate-pulse" />
                  <div className="h-32 rounded-lg bg-[#F1F5F9] animate-pulse" />
                  <div className="h-28 rounded-lg bg-[#F1F5F9] animate-pulse" />
                </div>
              )}

              {!loading && candidate && candidate.processing_status === 'failed' && (
                <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-4 text-sm text-[#991B1B]">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="font-semibold">Processing failed</p>
                      <p className="mt-1 text-xs leading-relaxed">
                        {candidate.error_message || 'Could not analyze this resume.'}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={retrying}
                      onClick={() => void handleRetryAnalysis()}
                      className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#FFFFFF] border border-[#FECACA] text-xs font-medium text-[#991B1B] shrink-0"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${retrying ? 'animate-spin' : ''}`} />
                      {retrying ? 'Retrying...' : 'Retry'}
                    </button>
                  </div>
                </div>
              )}

              {/* OVERVIEW TAB */}
              {!loading && candidate && activeTab === 'overview' && (
                <>
                  {analysis && (
                    <div className="flex items-center justify-between gap-4 pb-5 border-b border-[#E2E8F0]">
                      <div>
                        <p className="text-xs text-slate-500">Overall Match Score</p>
                        <div className="mt-1 flex items-baseline gap-2.5 flex-wrap">
                          <span className="text-3xl font-semibold font-mono tabular-nums text-[#0F172A]">
                            {Math.round(analysis.overall_score)}%
                          </span>
                          <span className="text-xs text-slate-500">
                            Scoring v{analysis.analysis_version}
                          </span>
                          {typeof (analysis.evidence?.experience_years_detected ??
                            extracted?.total_experience_years) === 'number' && (
                            <span className="text-xs text-slate-600 font-medium tabular-nums">
                              ·{' '}
                              {analysis.evidence?.experience_years_detected ??
                                extracted?.total_experience_years}{' '}
                              yrs exp.
                            </span>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={retrying}
                        onClick={() => void handleRetryAnalysis()}
                        className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-[#E2E8F0] text-xs font-medium text-slate-700 hover:bg-[#F1F5F9]"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${retrying ? 'animate-spin' : ''}`} />
                        Re-analyze
                      </button>
                    </div>
                  )}

                  {(analysis?.evidence?.overview || extracted?.professional_summary) && (
                    <section>
                      <h3 className="text-sm font-semibold text-[#0F172A]">Summary</h3>
                      <p className="mt-2 text-sm leading-relaxed text-slate-600">
                        {analysis?.evidence?.overview || extracted?.professional_summary}
                      </p>
                    </section>
                  )}

                  {/* Quick AI Buttons */}
                  <section className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void handleGenerateQuestions()}
                      className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] hover:bg-[#F1F5F9] text-xs font-medium text-[#0F172A]"
                    >
                      <MessageSquare className="h-3.5 w-3.5 text-[#4F46E5]" />
                      Interview Questions
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleGenerateEmail('outreach')}
                      className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] hover:bg-[#F1F5F9] text-xs font-medium text-[#0F172A]"
                    >
                      <Mail className="h-3.5 w-3.5 text-[#065F46]" />
                      Initial Outreach
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleGenerateEmail('shortlist_confirmation')}
                      className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] hover:bg-[#F1F5F9] text-xs font-medium text-[#0F172A]"
                    >
                      <Mail className="h-3.5 w-3.5 text-[#4F46E5]" />
                      Shortlist Confirm
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleGenerateEmail('rejection')}
                      className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] hover:bg-[#F1F5F9] text-xs font-medium text-[#0F172A]"
                    >
                      <Mail className="h-3.5 w-3.5 text-[#991B1B]" />
                      Rejection Draft
                    </button>
                  </section>

                  {/* Strengths */}
                  {analysis && analysis.strengths.length > 0 && (
                    <section>
                      <h3 className="text-sm font-semibold text-[#0F172A]">Evidence-backed Strengths</h3>
                      <ul className="mt-2.5 space-y-2.5">
                        {analysis.strengths.map((s, idx) => (
                          <li key={idx} className="pb-2.5 border-b border-[#F1F5F9] last:border-0">
                            <div className="flex items-start gap-2">
                              <CheckCircle2 className="h-4 w-4 text-[#065F46] shrink-0 mt-0.5" />
                              <div>
                                <p className="text-sm font-medium text-[#0F172A]">{s.title}</p>
                                <p className="mt-0.5 text-xs leading-relaxed text-slate-600">
                                  {s.evidence}
                                </p>
                              </div>
                            </div>
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}

                  {/* Gaps & Concerns */}
                  {analysis && analysis.gaps.length > 0 && (
                    <section>
                      <h3 className="text-sm font-semibold text-[#0F172A]">Skill Gaps & Concerns</h3>
                      <ul className="mt-2.5 space-y-2.5">
                        {analysis.gaps.map((g, idx) => (
                          <li key={idx} className="pb-2.5 border-b border-[#F1F5F9] last:border-0">
                            <div className="flex items-start gap-2">
                              {g.severity === 'critical' ? (
                                <XCircle className="h-4 w-4 text-[#991B1B] shrink-0 mt-0.5" />
                              ) : (
                                <AlertTriangle className="h-4 w-4 text-[#92400E] shrink-0 mt-0.5" />
                              )}
                              <div>
                                <p className="text-sm font-medium text-[#0F172A]">
                                  {g.title}{' '}
                                  <span className="text-xs font-normal text-slate-500">
                                    · {g.severity}
                                  </span>
                                </p>
                                <p className="mt-0.5 text-xs leading-relaxed text-slate-600">
                                  {g.detail}
                                </p>
                              </div>
                            </div>
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}

                  {/* Verification Warnings */}
                  {analysis && analysis.confidence_notes.length > 0 && (
                    <section className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] p-3.5">
                      <h4 className="text-xs font-semibold text-[#92400E]">Verification Notes</h4>
                      <ul className="mt-1.5 space-y-1 text-xs text-[#92400E]">
                        {analysis.confidence_notes.map((w, i) => (
                          <li key={i}>• {w}</li>
                        ))}
                      </ul>
                    </section>
                  )}

                  {/* Extracted Skills Taxonomy */}
                  {hasSkillsLists && extracted && (
                    <section className="space-y-3">
                      <h3 className="text-sm font-semibold text-[#0F172A]">Extracted Skills & Tools</h3>
                      <div className="grid grid-cols-1 gap-2.5 text-xs">
                        {extracted.technical_skills?.length > 0 && (
                          <div>
                            <span className="font-medium text-slate-700">Technical Skills: </span>
                            <span className="text-slate-600">
                              {extracted.technical_skills.join(', ')}
                            </span>
                          </div>
                        )}
                        {extracted.programming_languages?.length > 0 && (
                          <div>
                            <span className="font-medium text-slate-700">Programming Languages: </span>
                            <span className="text-slate-600">
                              {extracted.programming_languages.join(', ')}
                            </span>
                          </div>
                        )}
                        {extracted.frameworks_and_tools?.length > 0 && (
                          <div>
                            <span className="font-medium text-slate-700">Frameworks & Tools: </span>
                            <span className="text-slate-600">
                              {extracted.frameworks_and_tools.join(', ')}
                            </span>
                          </div>
                        )}
                      </div>
                    </section>
                  )}

                  {/* Experience */}
                  {extracted && extracted.employment_history?.length > 0 && (
                    <section>
                      <h3 className="text-sm font-semibold text-[#0F172A]">Experience</h3>
                      <div className="mt-2.5 space-y-3">
                        {extracted.employment_history.map((job, idx) => (
                          <div key={idx} className="pb-3 border-b border-[#F1F5F9] last:border-0">
                            <div className="flex items-baseline justify-between gap-2">
                              <p className="text-sm font-medium text-[#0F172A]">
                                {job.role || 'Role not specified'}
                              </p>
                              <span className="text-xs text-slate-500 tabular-nums shrink-0">
                                {job.duration || 'Dates unspecified'}
                              </span>
                            </div>
                            <p className="text-xs text-slate-500">
                              {job.company || 'Company not specified'}
                            </p>
                            {job.highlights.length > 0 && (
                              <ul className="mt-1.5 space-y-1 text-xs text-slate-600">
                                {job.highlights.map((h, i) => (
                                  <li key={i}>• {h}</li>
                                ))}
                              </ul>
                            )}
                          </div>
                        ))}
                      </div>
                    </section>
                  )}

                  {/* Internships */}
                  {extracted && extracted.internships?.length > 0 && (
                    <section>
                      <h3 className="text-sm font-semibold text-[#0F172A]">Internships</h3>
                      <div className="mt-2.5 space-y-3">
                        {extracted.internships.map((intern, idx) => (
                          <div key={idx} className="pb-3 border-b border-[#F1F5F9] last:border-0">
                            <div className="flex items-baseline justify-between gap-2">
                              <p className="text-sm font-medium text-[#0F172A]">
                                {intern.role || 'Intern'}
                              </p>
                              <span className="text-xs text-slate-500 tabular-nums shrink-0">
                                {intern.duration || 'Dates unspecified'}
                              </span>
                            </div>
                            <p className="text-xs text-slate-500">
                              {intern.company || 'Organization not specified'}
                            </p>
                            {intern.highlights?.length > 0 && (
                              <ul className="mt-1.5 space-y-1 text-xs text-slate-600">
                                {intern.highlights.map((h, i) => (
                                  <li key={i}>• {h}</li>
                                ))}
                              </ul>
                            )}
                          </div>
                        ))}
                      </div>
                    </section>
                  )}

                  {/* Projects */}
                  {extracted && extracted.projects?.length > 0 && (
                    <section>
                      <h3 className="text-sm font-semibold text-[#0F172A]">Projects</h3>
                      <div className="mt-2.5 space-y-3">
                        {extracted.projects.map((proj, idx) => (
                          <div key={idx} className="pb-3 border-b border-[#F1F5F9] last:border-0">
                            <p className="text-sm font-medium text-[#0F172A]">
                              {proj.name || 'Untitled Project'}
                            </p>
                            {proj.description && (
                              <p className="mt-0.5 text-xs text-slate-600 leading-relaxed">
                                {proj.description}
                              </p>
                            )}
                            {proj.technologies?.length > 0 && (
                              <p className="mt-1 text-[11px] text-slate-500">
                                <span className="font-medium text-slate-600">Tech:</span>{' '}
                                {proj.technologies.join(', ')}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    </section>
                  )}

                  {/* Education */}
                  {extracted && extracted.education?.length > 0 && (
                    <section>
                      <h3 className="text-sm font-semibold text-[#0F172A]">Education</h3>
                      <div className="mt-2 space-y-2">
                        {extracted.education.map((edu, idx) => (
                          <div
                            key={idx}
                            className="flex items-baseline justify-between gap-2 text-sm"
                          >
                            <div>
                              <span className="font-medium text-[#0F172A]">
                                {edu.degree || 'Degree not specified'}
                              </span>
                              <span className="text-slate-500">
                                {edu.institution ? ` · ${edu.institution}` : ''}
                              </span>
                            </div>
                            <span className="text-xs text-slate-500 tabular-nums shrink-0">
                              {edu.year || ''}
                            </span>
                          </div>
                        ))}
                      </div>
                    </section>
                  )}

                  {/* Certifications */}
                  {extracted && extracted.certifications?.length > 0 && (
                    <section>
                      <h3 className="text-sm font-semibold text-[#0F172A]">Certifications</h3>
                      <ul className="mt-2 space-y-1 text-xs text-slate-600">
                        {extracted.certifications.map((cert, idx) => (
                          <li key={idx}>• {cert}</li>
                        ))}
                      </ul>
                    </section>
                  )}

                  {/* Achievements */}
                  {extracted && extracted.achievements?.length > 0 && (
                    <section>
                      <h3 className="text-sm font-semibold text-[#0F172A]">Achievements</h3>
                      <ul className="mt-2 space-y-1 text-xs text-slate-600">
                        {extracted.achievements.map((ach, idx) => (
                          <li key={idx}>• {ach}</li>
                        ))}
                      </ul>
                    </section>
                  )}

                  {!analysis && candidate.processing_status !== 'failed' && (
                    <p className="text-sm text-slate-500">
                      This resume has been extracted and is ready for AI analysis. Use Analyze Resumes on the screener screen or click Re-analyze above.
                    </p>
                  )}
                </>
              )}

              {/* SCORE BREAKDOWN TAB */}
              {!loading && candidate && activeTab === 'breakdown' && (
                <>
                  {!analysis ? (
                    <p className="text-sm text-slate-500">
                      Run AI analysis on this candidate to inspect category scores and skill evidence.
                    </p>
                  ) : (
                    <>
                      <section className="space-y-4">
                        {[
                          {
                            label: 'Required Skills Alignment',
                            score: analysis.skill_score,
                            weight: analysis.scoring_weights.skills,
                            detail: analysis.evidence.score_explanations.skills,
                          },
                          {
                            label: 'Relevant Experience',
                            score: analysis.experience_score,
                            weight: analysis.scoring_weights.experience,
                            detail: analysis.evidence.score_explanations.experience,
                          },
                          {
                            label: 'Project Relevance',
                            score: analysis.project_score,
                            weight: analysis.scoring_weights.projects,
                            detail: analysis.evidence.score_explanations.projects,
                          },
                          {
                            label: 'Education & Certifications',
                            score: analysis.education_score,
                            weight: analysis.scoring_weights.education,
                            detail: analysis.evidence.score_explanations.education,
                          },
                          {
                            label: 'Preferred Skills',
                            score: analysis.preferred_skill_score,
                            weight: analysis.scoring_weights.preferredSkills,
                            detail: analysis.evidence.score_explanations.preferredSkills,
                          },
                        ].map((row) => (
                          <div key={row.label} className="pb-4 border-b border-[#F1F5F9] last:border-0">
                            <div className="flex items-center justify-between text-sm">
                              <span className="font-medium text-[#0F172A]">
                                {row.label}{' '}
                                <span className="text-xs font-normal text-slate-500 tabular-nums">
                                  ({Math.round(row.weight)}% weight)
                                </span>
                              </span>
                              <span className="font-mono font-semibold tabular-nums text-[#0F172A]">
                                {Math.round(row.score)}%
                              </span>
                            </div>
                            <div className="mt-2 h-2 w-full rounded-full bg-[#F1F5F9] overflow-hidden">
                              <div
                                className="h-full rounded-full transition-all"
                                style={{
                                  width: `${Math.max(2, Math.min(100, row.score))}%`,
                                  backgroundColor:
                                    row.score >= 80
                                      ? '#065F46'
                                      : row.score >= 60
                                      ? '#D97706'
                                      : '#991B1B',
                                }}
                              />
                            </div>
                            <p className="mt-1.5 text-xs text-slate-600">{row.detail}</p>
                          </div>
                        ))}
                      </section>

                      <section className="space-y-4">
                        <div>
                          <h4 className="text-sm font-semibold text-[#065F46]">
                            Matched Required Skills ({analysis.matched_skills.length})
                          </h4>
                          <div className="mt-2 space-y-2">
                            {analysis.matched_skills.length === 0 ? (
                              <p className="text-xs text-slate-500">None verified.</p>
                            ) : (
                              analysis.matched_skills.map((s, i) => (
                                <div key={i} className="text-xs">
                                  <span className="font-medium text-[#0F172A]">{s.skill}</span>
                                  {s.evidence && (
                                    <span className="text-slate-600"> — {s.evidence}</span>
                                  )}
                                </div>
                              ))
                            )}
                          </div>
                        </div>

                        {analysis.partial_matches.length > 0 && (
                          <div>
                            <h4 className="text-sm font-semibold text-[#92400E]">
                              Partially Matched ({analysis.partial_matches.length})
                            </h4>
                            <div className="mt-2 space-y-2">
                              {analysis.partial_matches.map((s, i) => (
                                <div key={i} className="text-xs">
                                  <span className="font-medium text-[#0F172A]">{s.skill}</span>
                                  {s.evidence && (
                                    <span className="text-slate-600"> — {s.evidence}</span>
                                  )}
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {analysis.missing_skills.length > 0 && (
                          <div>
                            <h4 className="text-sm font-semibold text-[#991B1B]">
                              Missing Required Skills ({analysis.missing_skills.length})
                            </h4>
                            <div className="mt-2 space-y-1.5">
                              {analysis.missing_skills.map((s, i) => (
                                <div key={i} className="text-xs text-slate-700">
                                  <span className="font-medium text-[#0F172A]">{s.skill}</span>
                                  {s.evidence && (
                                    <span className="text-slate-500"> — {s.evidence}</span>
                                  )}
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {analysis.evidence.relevant_projects.length > 0 && (
                          <div>
                            <h4 className="text-sm font-semibold text-[#0F172A]">Project Evaluation</h4>
                            <div className="mt-2 space-y-2">
                              {analysis.evidence.relevant_projects.map((p, i) => (
                                <div
                                  key={i}
                                  className="text-xs pb-2 border-b border-[#F1F5F9] last:border-0"
                                >
                                  <span className="font-medium text-[#0F172A]">{p.name}</span>
                                  <span className="text-slate-500"> · {p.relevance} relevance</span>
                                  <p className="mt-0.5 text-slate-600">{p.reason}</p>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </section>
                    </>
                  )}
                </>
              )}

              {/* AI ASSISTANCE TAB */}
              {!loading && candidate && activeTab === 'ai' && (
                <div className="space-y-6">
                  {/* Interview Question Generator Controls */}
                  <div className="space-y-2.5">
                    <p className="text-xs font-semibold text-[#0F172A]">Interview Question Generator</p>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={loadingQuestions}
                        onClick={() => void handleGenerateQuestions()}
                        className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white text-xs font-medium disabled:opacity-60"
                      >
                        {loadingQuestions ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <MessageSquare className="h-3.5 w-3.5" />
                        )}
                        {questions ? 'Regenerate Questions' : 'Generate Interview Questions'}
                      </button>

                      {questions && !activeQuestionSetId && (
                        <button
                          type="button"
                          disabled={savingQuestions}
                          onClick={() => void handleSaveQuestionSetManually()}
                          className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] hover:bg-[#F1F5F9] text-xs font-medium text-[#0F172A] disabled:opacity-60"
                        >
                          {savingQuestions ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Save className="h-3.5 w-3.5" />
                          )}
                          Save Set
                        </button>
                      )}

                      {questionSets.length > 0 && (
                        <select
                          value={activeQuestionSetId || ''}
                          onChange={(e) => {
                            const found = questionSets.find((s) => s.id === e.target.value);
                            if (found) {
                              setActiveQuestionSetId(found.id);
                              setQuestions(found.questions);
                            }
                          }}
                          aria-label="Load saved question set"
                          className="h-9 px-2.5 rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] text-xs text-slate-700"
                        >
                          {questionSets.map((s, idx) => (
                            <option key={s.id} value={s.id}>
                              Saved Set {questionSets.length - idx} ({formatRelativeDate(s.created_at)})
                            </option>
                          ))}
                        </select>
                      )}
                    </div>

                    {questionPersistenceWarning && (
                      <div className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-xs text-[#92400E]">
                        {questionPersistenceWarning}
                      </div>
                    )}
                  </div>

                  {/* Email Draft Generator Controls (All 4 Types) */}
                  <div className="space-y-2.5 pt-2 border-t border-[#F1F5F9]">
                    <p className="text-xs font-semibold text-[#0F172A]">Generate Email Drafts</p>
                    <div className="flex flex-wrap gap-2">
                      {(
                        [
                          'outreach',
                          'shortlist_confirmation',
                          'follow_up',
                          'rejection',
                        ] as EmailDraftType[]
                      ).map((type) => {
                        const meta = EMAIL_TYPE_META[type];
                        return (
                          <button
                            key={type}
                            type="button"
                            disabled={loadingEmail !== null}
                            onClick={() => void handleGenerateEmail(type)}
                            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] hover:bg-[#F1F5F9] text-xs font-medium text-[#0F172A] disabled:opacity-60"
                          >
                            {loadingEmail === type ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Mail className={`h-3.5 w-3.5 ${meta.iconColor}`} />
                            )}
                            {meta.label}
                          </button>
                        );
                      })}
                    </div>

                    {emailPersistenceWarning && (
                      <div className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-xs text-[#92400E]">
                        {emailPersistenceWarning}
                      </div>
                    )}
                  </div>

                  {/* Questions List with Difficulty Filter */}
                  {questions && questions.length > 0 && (
                    <section className="space-y-3 pt-2 border-t border-[#F1F5F9]">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-sm font-semibold text-[#0F172A]">
                          Tailored Interview Questions ({filteredQuestions.length})
                        </h3>
                        <button
                          type="button"
                          onClick={() =>
                            void copyText(
                              'questions',
                              filteredQuestions
                                .map(
                                  (q, i) =>
                                    `${i + 1}. [${q.category} · ${q.difficulty || 'Intermediate'}] ${q.question}\nRationale: ${q.rationale || '—'}\nLook for: ${q.what_to_listen_for}`
                                )
                                .join('\n\n')
                            )
                          }
                          className="inline-flex items-center gap-1 text-xs font-medium text-[#4F46E5]"
                        >
                          {copiedKey === 'questions' ? (
                            <Check className="h-3.5 w-3.5" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                          {copiedKey === 'questions' ? 'Copied' : 'Copy all'}
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {(['All', 'Beginner', 'Intermediate', 'Advanced'] as const).map((level) => (
                          <button
                            key={level}
                            type="button"
                            onClick={() => setQuestionDifficultyFilter(level)}
                            className={`px-2.5 py-1 rounded-md text-xs font-medium border transition-colors ${
                              questionDifficultyFilter === level
                                ? 'border-[#4F46E5] bg-[#EEF2FF] text-[#4F46E5]'
                                : 'border-[#E2E8F0] bg-[#FFFFFF] text-slate-600 hover:bg-[#F8FAFC]'
                            }`}
                          >
                            {level}
                          </button>
                        ))}
                      </div>

                      {filteredQuestions.length === 0 ? (
                        <p className="text-xs text-slate-500">
                          No questions at the {questionDifficultyFilter} level in this set.
                        </p>
                      ) : (
                        <ol className="space-y-3">
                          {filteredQuestions.map((q, idx) => {
                            const difficulty: QuestionDifficulty = q.difficulty || 'Intermediate';
                            return (
                              <li key={idx} className="rounded-lg border border-[#E2E8F0] p-3.5 space-y-1.5">
                                <div className="flex items-center justify-between gap-2 flex-wrap">
                                  <span className="text-xs font-medium text-[#4F46E5]">
                                    {q.category}
                                  </span>
                                  <span
                                    className={`text-[11px] font-medium px-2 py-0.5 rounded border ${
                                      DIFFICULTY_STYLES[difficulty] || DIFFICULTY_STYLES.Intermediate
                                    }`}
                                  >
                                    {difficulty}
                                  </span>
                                </div>
                                <p className="text-sm font-medium text-[#0F172A]">{q.question}</p>
                                {q.rationale && (
                                  <p className="text-xs text-slate-600">
                                    <span className="font-medium text-slate-700">Why ask:</span>{' '}
                                    {q.rationale}
                                  </p>
                                )}
                                <p className="text-xs text-slate-600">
                                  <span className="font-medium text-slate-700">
                                    What to listen for:
                                  </span>{' '}
                                  {q.what_to_listen_for}
                                </p>
                              </li>
                            );
                          })}
                        </ol>
                      )}
                    </section>
                  )}

                  {/* Saved Drafts List & Editor */}
                  {(emailDraft || savedDrafts.length > 0) && (
                    <section className="space-y-3 pt-2 border-t border-[#F1F5F9]">
                      {savedDrafts.length > 0 && (
                        <div className="space-y-1.5">
                          <h4 className="text-xs font-semibold text-slate-700">
                            Saved Drafts ({savedDrafts.length})
                          </h4>
                          <div className="flex flex-wrap gap-1.5">
                            {savedDrafts.map((d) => {
                              const isSelected = emailDraft?.id === d.id;
                              return (
                                <button
                                  key={d.id}
                                  type="button"
                                  onClick={() =>
                                    setEmailDraft({
                                      id: d.id,
                                      type: d.draft_type,
                                      subject: d.subject,
                                      body: d.body,
                                      created_at: d.created_at,
                                      updated_at: d.updated_at,
                                    })
                                  }
                                  className={`px-2.5 py-1 rounded-md text-xs border transition-colors ${
                                    isSelected
                                      ? 'border-[#4F46E5] bg-[#EEF2FF] text-[#4F46E5] font-medium'
                                      : 'border-[#E2E8F0] bg-[#FFFFFF] text-slate-600 hover:bg-[#F8FAFC]'
                                  }`}
                                >
                                  {EMAIL_TYPE_META[d.draft_type]?.shortLabel || d.draft_type} ·{' '}
                                  {formatRelativeDate(d.updated_at)}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {emailDraft && (
                        <div className="space-y-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <h3 className="text-sm font-semibold text-[#0F172A]">
                              Editable {EMAIL_TYPE_META[emailDraft.type]?.label || 'Email'} Draft
                            </h3>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                disabled={savingDraft}
                                onClick={() => void handleSaveEmailDraft()}
                                className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md bg-[#4F46E5] hover:bg-[#4338CA] text-white text-xs font-medium disabled:opacity-60"
                              >
                                {savingDraft ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <Save className="h-3 w-3" />
                                )}
                                {emailDraft.id ? 'Save Changes' : 'Save Draft'}
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void copyText(
                                    'email',
                                    `Subject: ${emailDraft.subject}\n\n${emailDraft.body}`
                                  )
                                }
                                className="inline-flex items-center gap-1 text-xs font-medium text-[#4F46E5]"
                              >
                                {copiedKey === 'email' ? (
                                  <Check className="h-3.5 w-3.5" />
                                ) : (
                                  <Copy className="h-3.5 w-3.5" />
                                )}
                                {copiedKey === 'email' ? 'Copied' : 'Copy'}
                              </button>
                              {emailDraft.id && (
                                confirmDeleteDraftId === emailDraft.id ? (
                                  <div className="flex items-center gap-1">
                                    <button
                                      type="button"
                                      onClick={() => void handleDeleteDraft(emailDraft.id!)}
                                      className="h-7 px-2 rounded bg-[#991B1B] text-white text-[11px] font-medium"
                                    >
                                      Delete
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteDraftId(null)}
                                      className="h-7 px-2 rounded text-[11px] text-slate-600 hover:bg-[#F1F5F9]"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteDraftId(emailDraft.id!)}
                                    className="p-1 rounded text-slate-400 hover:text-[#991B1B] hover:bg-[#FEF2F2]"
                                    aria-label="Delete saved email draft"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                )
                              )}
                            </div>
                          </div>

                          <input
                            type="text"
                            value={emailDraft.subject}
                            onChange={(e) =>
                              setEmailDraft({ ...emailDraft, subject: e.target.value })
                            }
                            aria-label="Email subject"
                            className="w-full h-10 px-3 rounded-lg border border-[#E2E8F0] text-sm font-medium text-[#0F172A]"
                          />
                          <textarea
                            rows={10}
                            value={emailDraft.body}
                            onChange={(e) => setEmailDraft({ ...emailDraft, body: e.target.value })}
                            aria-label="Email body"
                            className="w-full p-3 rounded-lg border border-[#E2E8F0] text-sm leading-relaxed text-[#0F172A]"
                          />
                          <p className="text-xs text-slate-500">
                            Drafts are never sent automatically. Review, edit, and save changes before copying into your email client.
                          </p>
                        </div>
                      )}
                    </section>
                  )}

                  {!questions &&
                    !emailDraft &&
                    savedDrafts.length === 0 &&
                    !loadingQuestions &&
                    !loadingEmail && (
                      <div className="rounded-lg border border-dashed border-[#E2E8F0] p-6 text-center text-sm text-slate-500">
                        Generate tailored interview questions with difficulty ratings or draft Outreach, Shortlist Confirmation, Follow-Up, and Rejection emails.
                      </div>
                    )}
                </div>
              )}

              {/* NOTES & HISTORY TAB */}
              {!loading && candidate && activeTab === 'activity' && (
                <div className="space-y-6">
                  <section>
                    <h3 className="text-sm font-semibold text-[#0F172A]">Internal Recruiter Notes</h3>
                    <div className="mt-2.5 flex gap-2">
                      <input
                        type="text"
                        value={noteInput}
                        onChange={(e) => setNoteInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void handleAddNote();
                        }}
                        placeholder="Add feedback, availability, or follow-up note..."
                        className="flex-1 h-9 px-3 rounded-lg border border-[#E2E8F0] text-sm text-[#0F172A]"
                      />
                      <button
                        type="button"
                        disabled={savingNote || !noteInput.trim()}
                        onClick={() => void handleAddNote()}
                        className="inline-flex items-center gap-1 h-9 px-3 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white text-xs font-medium disabled:opacity-50"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Save
                      </button>
                    </div>
                    <div className="mt-3 space-y-2">
                      {(candidate.recruiter_notes || []).length === 0 ? (
                        <p className="text-xs text-slate-500">No internal notes recorded yet.</p>
                      ) : (
                        (candidate.recruiter_notes || []).map((n) => (
                          <div key={n.id} className="rounded-lg border border-[#E2E8F0] p-3">
                            <p className="text-sm text-[#0F172A]">{n.note}</p>
                            <p className="mt-1 text-xs text-slate-500 tabular-nums">
                              {formatRelativeDate(n.created_at)}
                            </p>
                          </div>
                        ))
                      )}
                    </div>
                  </section>

                  <section>
                    <h3 className="text-sm font-semibold text-[#0F172A]">Status History</h3>
                    <div className="mt-2.5 space-y-2.5">
                      {(candidate.status_history || []).length === 0 ? (
                        <p className="text-xs text-slate-500">No status transitions recorded yet.</p>
                      ) : (
                        (candidate.status_history || []).map((h) => (
                          <div
                            key={h.id}
                            className="pb-2.5 border-b border-[#F1F5F9] last:border-0 text-xs"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-medium text-[#0F172A]">
                                {h.previous_status
                                  ? `${h.previous_status} → ${h.new_status}`
                                  : h.new_status}
                              </span>
                              <span className="text-slate-500 tabular-nums">
                                {formatRelativeDate(h.created_at)}
                              </span>
                            </div>
                            {h.notes && <p className="mt-0.5 text-slate-600">{h.notes}</p>}
                          </div>
                        ))
                      )}
                    </div>
                  </section>
                </div>
              )}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
