import {
  ArrowUpDown,
  CheckCircle2,
  GitCompare,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { BulkUploadZone } from '../components/BulkUploadZone';
import { CandidateCompareModal } from '../components/CandidateCompareModal';
import { CandidateDrawer } from '../components/CandidateDrawer';
import { JobModal } from '../components/JobModal';
import { RecommendationBadge } from '../components/RecommendationBadge';
import { useToast } from '../components/Toast';
import { useAuth } from '../contexts/AuthContext';
import { apiFetch } from '../lib/api';
import type { Candidate, Job } from '../types';

type FilterTab = 'all' | 'Strong Fit' | 'Potential' | 'Skip' | 'shortlisted';
type SortField = 'score' | 'name' | 'experience';

const STALE_ANALYZING_MS = 90 * 1000;

function isCandidateStaleAnalyzing(c: Candidate): boolean {
  if (c.processing_status !== 'analyzing') return false;
  const updatedMs = new Date(c.updated_at).getTime();
  return Number.isNaN(updatedMs) || Date.now() - updatedMs > STALE_ANALYZING_MS;
}

function isCandidatePending(c: Candidate, isCurrentlyAnalyzing: boolean): boolean {
  return (
    c.processing_status === 'uploaded' ||
    c.processing_status === 'extracted' ||
    c.processing_status === 'failed' ||
    (!isCurrentlyAnalyzing && isCandidateStaleAnalyzing(c))
  );
}

interface ResumeScreenerPageProps {
  jobs: Job[];
  selectedJobId: string;
  onSelectJob: (id: string) => void;
  onRefreshJobs: () => Promise<void>;
  onLoadSample: () => Promise<void>;
  onResetDemo: () => Promise<void>;
  loadingSample: boolean;
  refreshToken: number;
}

const ONBOARDING_STEPS = [
  'Create a job opening with required skills and scoring weights',
  'Or load the real 4-candidate PDF demo pipeline',
  'Upload multiple PDF or DOCX resumes into private storage',
  'Run AI resume extraction & evidence-backed Gemini analysis',
  'Inspect score breakdowns, strengths, gaps, and original files',
  'Compare 2–4 candidates side by side with diff highlighting',
  'Shortlist, add notes, generate interview questions & emails',
  'Track decisions in Shortlist & Actions or draft postings in JD → Job Post',
];

export function ResumeScreenerPage({
  jobs,
  selectedJobId,
  onSelectJob,
  onRefreshJobs,
  onLoadSample,
  onResetDemo,
  loadingSample,
  refreshToken,
}: ResumeScreenerPageProps) {
  const { notify } = useToast();
  const { profile } = useAuth();

  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [loadingCandidates, setLoadingCandidates] = useState(false);

  const [analyzing, setAnalyzing] = useState(false);
  const [analysisProgress, setAnalysisProgress] = useState<{
    current: number;
    total: number;
    currentName: string;
    succeeded: number;
    failed: number;
  } | null>(null);

  const [filterTab, setFilterTab] = useState<FilterTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortField, setSortField] = useState<SortField>('score');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const [drawerCandidateId, setDrawerCandidateId] = useState<string | null>(null);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [compareOpen, setCompareOpen] = useState(false);

  const [jobModalOpen, setJobModalOpen] = useState(false);
  const [editingJob, setEditingJob] = useState<Job | null>(null);

  const [deleteJobModalOpen, setDeleteJobModalOpen] = useState(false);
  const [deletingJob, setDeletingJob] = useState(false);

  const [resetDemoModalOpen, setResetDemoModalOpen] = useState(false);
  const [resettingDemo, setResettingDemo] = useState(false);
  const fetchSeqRef = useRef(0);
  const analyzingRef = useRef(false);

  const selectedJob = useMemo(
    () => jobs.find((j) => j.id === selectedJobId) || null,
    [jobs, selectedJobId]
  );

  const hasSampleData = useMemo(() => jobs.some((j) => j.is_sample), [jobs]);

  const fetchCandidates = useCallback(async (): Promise<Candidate[]> => {
    const seq = ++fetchSeqRef.current;
    if (!selectedJobId) {
      setCandidates([]);
      return [];
    }
    setLoadingCandidates(true);
    try {
      const data = await apiFetch<Candidate[]>(
        `/api/candidates?jobId=${encodeURIComponent(selectedJobId)}`
      );
      if (seq === fetchSeqRef.current) {
        setCandidates(data);
      }
      return data;
    } catch (err) {
      if (seq === fetchSeqRef.current) {
        notify(err instanceof Error ? err.message : 'Failed to load candidates.', 'error');
      }
      return [];
    } finally {
      if (seq === fetchSeqRef.current) {
        setLoadingCandidates(false);
      }
    }
  }, [selectedJobId, notify]);

  useEffect(() => {
    void fetchCandidates();
  }, [fetchCandidates, refreshToken]);

  const analyzeCandidateTargets = useCallback(
    async (targets: Candidate[]) => {
      if (!selectedJobId || analyzingRef.current || targets.length === 0) return;

      analyzingRef.current = true;
      setAnalyzing(true);
      let succeeded = 0;
      let failed = 0;
      const errors: string[] = [];

      try {
        for (let i = 0; i < targets.length; i++) {
          const target = targets[i];
          setAnalysisProgress({
            current: i + 1,
            total: targets.length,
            currentName: target.name || target.file_name,
            succeeded,
            failed,
          });

          try {
            const res = await apiFetch<{
              analyzed: Array<{ candidateId: string; name: string; overall_score: number }>;
              failed: Array<{ candidateId: string; name: string; error: string }>;
            }>('/api/resumes/analyze', {
              method: 'POST',
              body: JSON.stringify({
                jobId: selectedJobId,
                candidateIds: [target.id],
              }),
            });

            if (res.analyzed.length > 0) {
              succeeded++;
            } else if (res.failed.length > 0) {
              failed++;
              errors.push(`${target.name}: ${res.failed[0].error}`);
            }
          } catch (err) {
            failed++;
            errors.push(`${target.name}: ${err instanceof Error ? err.message : 'Analysis failed.'}`);
          }
        }

        await fetchCandidates();

        if (succeeded > 0 && failed === 0) {
          notify(`Analyzed and ranked ${succeeded} candidate(s).`, 'success');
        } else if (succeeded > 0 && failed > 0) {
          notify(
            `Analyzed ${succeeded} candidate(s), ${failed} failed (${errors[0]}).`,
            'error'
          );
        } else if (failed > 0) {
          notify(`Analysis failed for ${failed} resume(s): ${errors[0]}`, 'error');
        }
      } finally {
        analyzingRef.current = false;
        setAnalyzing(false);
        setAnalysisProgress(null);
      }
    },
    [selectedJobId, fetchCandidates, notify]
  );

  // Incremental per-candidate analysis to avoid HTTP timeouts on larger batches
  async function handleAnalyzePending() {
    if (!selectedJobId || analyzingRef.current) return;

    const pending = candidates.filter((c) => isCandidatePending(c, analyzing));

    if (pending.length === 0) {
      notify('All uploaded resumes for this job are already analyzed.', 'info');
      return;
    }

    await analyzeCandidateTargets(pending);
  }

  const handleUploadComplete = useCallback(
    async (uploadedCandidateIds?: string[]) => {
      const latest = await fetchCandidates();
      if (!uploadedCandidateIds || uploadedCandidateIds.length === 0) return;
      const idSet = new Set(uploadedCandidateIds);
      const newlyUploaded = latest.filter(
        (c) => idSet.has(c.id) && c.processing_status !== 'analyzed'
      );
      if (newlyUploaded.length > 0) {
        await analyzeCandidateTargets(newlyUploaded);
      }
    },
    [fetchCandidates, analyzeCandidateTargets]
  );

  async function handleQuickShortlist(candidate: Candidate) {
    try {
      await apiFetch(`/api/candidates/${candidate.id}/shortlist`, {
        method: 'POST',
        body: JSON.stringify({ notes: 'Shortlisted from Resume Screener table' }),
      });
      await fetchCandidates();
      notify(`${candidate.name} shortlisted.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not shortlist candidate.', 'error');
    }
  }

  async function handleRetrySingle(candidate: Candidate) {
    try {
      await apiFetch(`/api/resumes/${candidate.id}/retry`, { method: 'POST' });
      await fetchCandidates();
      notify(`Re-analyzed ${candidate.name}.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Retry failed.', 'error');
    }
  }

  async function handleConfirmDeleteJob() {
    if (!selectedJob) return;
    setDeletingJob(true);
    try {
      const res = await apiFetch<{ deleted: boolean; storage_warning?: string | null }>(
        `/api/jobs/${selectedJob.id}`,
        { method: 'DELETE' }
      );
      if (res.storage_warning) {
        notify(`Deleted "${selectedJob.title}", with warning: ${res.storage_warning}`, 'error');
      } else {
        notify(`Deleted "${selectedJob.title}" and associated resumes.`, 'success');
      }
      setCompareIds([]);
      setDeleteJobModalOpen(false);
      await onRefreshJobs();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to delete job.', 'error');
    } finally {
      setDeletingJob(false);
    }
  }

  async function handleConfirmResetDemo() {
    setResettingDemo(true);
    try {
      await onResetDemo();
      setCompareIds([]);
      setResetDemoModalOpen(false);
    } finally {
      setResettingDemo(false);
    }
  }

  function toggleCompare(id: string) {
    setCompareIds((prev) => {
      if (prev.includes(id)) return prev.filter((item) => item !== id);
      if (prev.length >= 4) {
        notify('You can compare up to 4 candidates at a time.', 'info');
        return prev;
      }
      return [...prev, id];
    });
  }

  // Real KPI Metrics
  const kpis = useMemo(() => {
    const analyzed = candidates.filter((c) => c.latest_analysis);
    const awaitingReview = candidates.filter(
      (c) => c.current_stage === 'Uploaded' || c.current_stage === 'Analyzed'
    );
    const strongFits = analyzed.filter((c) => c.latest_analysis?.recommendation === 'Strong Fit');
    const avgScore =
      analyzed.length > 0
        ? Math.round(
            analyzed.reduce((sum, c) => sum + (c.latest_analysis?.overall_score || 0), 0) /
              analyzed.length
          )
        : 0;
    const pendingCount = candidates.filter((c) => isCandidatePending(c, analyzing)).length;

    return {
      total: candidates.length,
      analyzed: analyzed.length,
      awaitingReview: awaitingReview.length,
      strongFits: strongFits.length,
      avgScore,
      pendingCount,
    };
  }, [candidates, analyzing]);

  // Chart data (top 8 scored candidates)
  const chartData = useMemo(() => {
    return candidates
      .filter((c) => c.latest_analysis)
      .sort((a, b) => (b.latest_analysis?.overall_score || 0) - (a.latest_analysis?.overall_score || 0))
      .slice(0, 8)
      .map((c, idx) => ({
        id: c.id,
        name: c.name.length > 20 ? `${c.name.slice(0, 19)}…` : c.name,
        fullName: c.name,
        rank: idx + 1,
        score: Math.round(c.latest_analysis?.overall_score || 0),
        recommendation: c.latest_analysis?.recommendation || 'Skip',
      }));
  }, [candidates, analyzing]);

  // Filtered + sorted table rows
  const filteredCandidates = useMemo(() => {
    let list = [...candidates];
    if (filterTab === 'shortlisted') {
      list = list.filter((c) =>
        ['Shortlisted', 'Interview', 'Interview Scheduled', 'Interview Completed', 'Selected'].includes(
          c.current_stage
        )
      );
    } else if (filterTab !== 'all') {
      list = list.filter((c) => c.latest_analysis?.recommendation === filterTab);
    }

    const q = searchQuery.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (c) =>
          c.name.toLowerCase().includes(q) ||
          (c.email || '').toLowerCase().includes(q) ||
          c.file_name.toLowerCase().includes(q) ||
          (c.extracted_data?.technical_skills || []).some((s) => s.toLowerCase().includes(q))
      );
    }

    list.sort((a, b) => {
      let cmp = 0;
      if (sortField === 'score') {
        cmp = (a.latest_analysis?.overall_score ?? -1) - (b.latest_analysis?.overall_score ?? -1);
      } else if (sortField === 'name') {
        cmp = a.name.localeCompare(b.name);
      } else {
        const expA =
          a.latest_analysis?.evidence.experience_years_detected ??
          a.extracted_data?.total_experience_years ??
          -1;
        const expB =
          b.latest_analysis?.evidence.experience_years_detected ??
          b.extracted_data?.total_experience_years ??
          -1;
        cmp = expA - expB;
      }
      return sortDir === 'desc' ? -cmp : cmp;
    });

    return list;
  }, [candidates, filterTab, searchQuery, sortField, sortDir]);

  function toggleSort(field: SortField) {
    if (sortField === field) {
      setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortField(field);
      setSortDir(field === 'name' ? 'asc' : 'desc');
    }
  }

  return (
    <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      {/* Page Header + Job Selector */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#0F172A]">Resume Screener</h1>
          <p className="mt-1 text-sm text-slate-600">
            Upload multiple PDF or DOCX resumes and rank candidates with transparent evidence.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedJobId}
            onChange={(e) => {
              onSelectJob(e.target.value);
              setCompareIds([]);
            }}
            aria-label="Select job opening"
            className="h-9 min-w-[220px] max-w-xs px-3 rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] text-sm font-medium text-[#0F172A]"
          >
            {jobs.length === 0 ? (
              <option value="">No job openings yet</option>
            ) : (
              jobs.map((j) => (
                <option key={j.id} value={j.id}>
                  {j.title} {j.is_sample ? '[DEMO]' : ''}
                </option>
              ))
            )}
          </select>

          {selectedJob && (
            <button
              type="button"
              onClick={() => {
                setEditingJob(selectedJob);
                setJobModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] hover:bg-[#F1F5F9] text-xs font-medium text-slate-700"
              title="Edit job requirements and scoring weights"
            >
              <Pencil className="h-3.5 w-3.5" />
              Edit JD
            </button>
          )}

          {hasSampleData && (
            <button
              type="button"
              onClick={() => setResetDemoModalOpen(true)}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] hover:bg-[#FEF2F2] hover:border-[#FECACA] hover:text-[#991B1B] text-xs font-medium text-slate-600 whitespace-nowrap"
              title="Remove only sample [DEMO] records"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset Demo
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setEditingJob(null);
              setJobModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white text-xs font-medium whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            New Job Opening
          </button>
        </div>
      </div>

      {/* First-Time Recruiter Onboarding Empty State */}
      {jobs.length === 0 ? (
        <section className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl p-8 space-y-6">
          <div className="max-w-2xl">
            <h2 className="text-lg font-semibold text-[#0F172A]">
              Welcome to HireFlow AI — Start screening in 8 quick steps
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Create your first job opening to upload real resumes, or launch the real end-to-end sample demo pipeline using 4 generated PDF resumes.
            </p>
          </div>

          <ol className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs text-slate-700">
            {ONBOARDING_STEPS.map((step, i) => (
              <li
                key={i}
                className="flex items-start gap-3 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3"
              >
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#EEF2FF] text-[#4F46E5] font-mono font-semibold text-[11px]">
                  {i + 1}
                </span>
                <span className="leading-relaxed">{step}</span>
              </li>
            ))}
          </ol>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => {
                setEditingJob(null);
                setJobModalOpen(true);
              }}
              className="inline-flex items-center gap-2 h-10 px-4 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white text-sm font-medium"
            >
              <Plus className="h-4 w-4" />
              Create Job Opening
            </button>
            <button
              type="button"
              disabled={loadingSample}
              onClick={() => void onLoadSample()}
              className="inline-flex items-center gap-2 h-10 px-4 rounded-lg border border-[#C7D2FE] bg-[#EEF2FF] hover:bg-[#E0E7FF] text-[#4F46E5] text-sm font-medium disabled:opacity-60"
            >
              {loadingSample ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Sparkles className="h-4 w-4" />
              )}
              {loadingSample ? 'Running Demo...' : 'Load Sample Resumes'}
            </button>
          </div>
        </section>
      ) : (
        <>
          {/* Selected Job Summary + Bulk Upload Zone */}
          <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl p-5 space-y-4">
            {selectedJob && (
              <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4 pb-4 border-b border-[#F1F5F9]">
                <div className="min-w-0">
                  <div className="flex items-center flex-wrap gap-2">
                    <h2 className="text-base font-semibold text-[#0F172A]">{selectedJob.title}</h2>
                    {selectedJob.is_sample && (
                      <span className="text-[11px] font-semibold text-[#4F46E5] bg-[#EEF2FF] px-1.5 py-0.5 rounded">
                        DEMO
                      </span>
                    )}
                    <span className="text-[11px] font-medium capitalize px-1.5 py-0.5 rounded bg-[#F1F5F9] text-slate-600">
                      {selectedJob.status}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center flex-wrap gap-x-2 gap-y-0.5 text-xs text-slate-500">
                    {selectedJob.company_name && <span>{selectedJob.company_name}</span>}
                    {selectedJob.department && (
                      <>
                        {selectedJob.company_name && <span aria-hidden="true">·</span>}
                        <span>{selectedJob.department}</span>
                      </>
                    )}
                    {selectedJob.location && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{selectedJob.location}</span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">
                      {selectedJob.experience_min}
                      {selectedJob.experience_max ? `–${selectedJob.experience_max}` : '+'} yrs
                      experience
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{selectedJob.employment_type || 'Full-time'}</span>
                  </div>
                  {selectedJob.required_skills.length > 0 && (
                    <p className="mt-2 text-xs text-slate-600">
                      <span className="font-medium text-slate-700">Required skills:</span>{' '}
                      {selectedJob.required_skills.join(', ')}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={analyzing || !selectedJobId || kpis.pendingCount === 0}
                    onClick={() => void handleAnalyzePending()}
                    className="inline-flex items-center gap-2 h-9 px-4 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white text-xs font-medium transition-colors disabled:opacity-50 whitespace-nowrap"
                  >
                    {analyzing ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5" />
                    )}
                    {analyzing
                      ? 'Analyzing...'
                      : kpis.pendingCount > 0
                      ? `Analyze Resumes (${kpis.pendingCount})`
                      : 'All Analyzed'}
                  </button>

                  <button
                    type="button"
                    onClick={() => setDeleteJobModalOpen(true)}
                    className="h-9 px-2.5 rounded-lg border border-[#E2E8F0] text-slate-400 hover:text-[#991B1B] hover:border-[#FECACA] hover:bg-[#FEF2F2]"
                    title="Delete job opening"
                    aria-label="Delete job opening"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* Incremental Analysis Progress Banner */}
            {analysisProgress && (
              <div className="rounded-lg border border-[#C7D2FE] bg-[#EEF2FF] px-4 py-3 text-xs space-y-2">
                <div className="flex items-center justify-between gap-2 text-[#312E81]">
                  <span className="font-semibold flex items-center gap-2">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Analyzing {analysisProgress.current} of {analysisProgress.total}:{' '}
                    {analysisProgress.currentName}
                  </span>
                  <span className="font-mono tabular-nums">
                    {analysisProgress.succeeded} ok · {analysisProgress.failed} failed
                  </span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-[#C7D2FE]/60 overflow-hidden">
                  <div
                    className="h-full bg-[#4F46E5] rounded-full transition-all duration-300"
                    style={{
                      width: `${Math.round(
                        ((analysisProgress.current - 1) / analysisProgress.total) * 100
                      )}%`,
                    }}
                  />
                </div>
              </div>
            )}

            {/* Accessible Native Label + Progress Queue + Batch History */}
            <BulkUploadZone
              selectedJobId={selectedJobId}
              disabled={analyzing}
              refreshToken={refreshToken}
              onRequireJob={() => {
                setEditingJob(null);
                setJobModalOpen(true);
              }}
              onUploadComplete={handleUploadComplete}
            />
          </div>

          {/* 5 KPI Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
            {[
              { label: 'Total Resumes', value: kpis.total, suffix: '' },
              { label: 'Analyzed', value: kpis.analyzed, suffix: '' },
              {
                label: 'Awaiting Review',
                value: kpis.awaitingReview,
                suffix: '',
                accent: kpis.awaitingReview > 0 ? 'text-[#92400E]' : undefined,
              },
              {
                label: 'Strong Fits',
                value: kpis.strongFits,
                suffix: '',
                accent: 'text-[#065F46]',
              },
              {
                label: 'Average Match Score',
                value: kpis.analyzed > 0 ? kpis.avgScore : '—',
                suffix: kpis.analyzed > 0 ? '%' : '',
              },
            ].map((stat) => (
              <div
                key={stat.label}
                className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl px-5 py-4"
              >
                <p className="text-xs font-medium text-slate-500">{stat.label}</p>
                <p
                  className={`mt-2 text-2xl font-semibold font-mono tabular-nums ${
                    stat.accent || 'text-[#0F172A]'
                  }`}
                >
                  {stat.value}
                  {stat.suffix}
                </p>
              </div>
            ))}
          </div>

          {/* Horizontal Bar Chart (Top Candidates) */}
          {chartData.length > 0 && (
            <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl p-5">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h2 className="text-sm font-semibold text-[#0F172A]">
                    Top Candidate Match Scores
                  </h2>
                  <p className="text-xs text-slate-500">
                    Click any candidate bar to inspect score breakdown and resume evidence.
                  </p>
                </div>
                <div className="hidden sm:flex items-center gap-4 text-xs text-slate-500">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm bg-[#065F46]" /> Strong Fit
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm bg-[#D97706]" /> Potential
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm bg-[#991B1B]" /> Skip
                  </span>
                </div>
              </div>

              <div className="w-full" style={{ height: Math.max(200, chartData.length * 40) }}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={chartData}
                    layout="vertical"
                    margin={{ top: 4, right: 44, left: 8, bottom: 4 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#F1F5F9" />
                    <XAxis
                      type="number"
                      domain={[0, 100]}
                      tickFormatter={(v) => `${v}%`}
                      tick={{ fontSize: 11, fill: '#64748B' }}
                      axisLine={{ stroke: '#E2E8F0' }}
                      tickLine={false}
                    />
                    <YAxis
                      type="category"
                      dataKey="name"
                      width={150}
                      tick={{ fontSize: 12, fill: '#0F172A' }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      cursor={{ fill: '#F8FAFC' }}
                      contentStyle={{
                        borderRadius: '8px',
                        border: '1px solid #E2E8F0',
                        fontSize: '12px',
                        boxShadow: '0 4px 12px rgba(15, 23, 42, 0.06)',
                      }}
                      formatter={(value) => [`${value}%`, 'Match Score']}
                    />
                    <Bar
                      dataKey="score"
                      radius={[0, 4, 4, 0]}
                      barSize={22}
                      onClick={(data) => {
                        if (data?.id) setDrawerCandidateId(String(data.id));
                      }}
                      className="cursor-pointer"
                    >
                      {chartData.map((entry) => (
                        <Cell
                          key={entry.id}
                          fill={
                            entry.recommendation === 'Strong Fit'
                              ? '#065F46'
                              : entry.recommendation === 'Potential'
                              ? '#D97706'
                              : '#991B1B'
                          }
                        />
                      ))}
                      <LabelList
                        dataKey="score"
                        position="right"
                        formatter={(v: unknown) => `${v}%`}
                        style={{
                          fontSize: 11,
                          fontWeight: 600,
                          fill: '#0F172A',
                          fontFamily: 'IBM Plex Mono',
                        }}
                      />
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          {/* Filter Toolbar & Ranked Candidate Table */}
          <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E2E8F0] flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
              <div className="flex items-center gap-1 p-1 bg-[#F1F5F9] rounded-lg overflow-x-auto">
                {(
                  [
                    { id: 'all', label: 'All Candidates' },
                    { id: 'Strong Fit', label: 'Strong Fit' },
                    { id: 'Potential', label: 'Potential' },
                    { id: 'Skip', label: 'Skip' },
                    { id: 'shortlisted', label: 'Shortlisted' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setFilterTab(tab.id)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      filterTab === tab.id
                        ? 'bg-[#FFFFFF] text-[#0F172A] shadow-sm'
                        : 'text-slate-600 hover:text-[#0F172A]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {compareIds.length >= 2 && (
                  <button
                    type="button"
                    onClick={() => setCompareOpen(true)}
                    className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#EEF2FF] text-[#4F46E5] text-xs font-medium whitespace-nowrap"
                  >
                    <GitCompare className="h-3.5 w-3.5" />
                    Compare ({compareIds.length})
                  </button>
                )}

                <div className="relative w-full sm:w-auto">
                  <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search name or skill..."
                    className="h-8 pl-8 pr-3 w-full sm:w-52 rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] text-xs text-[#0F172A] placeholder:text-slate-400"
                  />
                </div>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[820px] border-collapse text-sm">
                <thead>
                  <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-medium text-slate-500">
                    <th className="w-10 px-4 py-3 text-left" aria-label="Select for comparison" />
                    <th className="w-14 px-3 py-3 text-left">Rank</th>
                    <th className="px-4 py-3 text-left">
                      <button
                        type="button"
                        onClick={() => toggleSort('name')}
                        className="inline-flex items-center gap-1 hover:text-[#0F172A]"
                      >
                        Candidate
                        <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="px-4 py-3 text-left">
                      <button
                        type="button"
                        onClick={() => toggleSort('experience')}
                        className="inline-flex items-center gap-1 hover:text-[#0F172A]"
                      >
                        Relevant Exp.
                        <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="px-4 py-3 text-left">Skills Match</th>
                    <th className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => toggleSort('score')}
                        className="inline-flex items-center gap-1 hover:text-[#0F172A] ml-auto"
                      >
                        Score
                        <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="px-4 py-3 text-left">Recommendation</th>
                    <th className="px-4 py-3 text-left">Status</th>
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9]">
                  {loadingCandidates ? (
                    Array.from({ length: 4 }).map((_, i) => (
                      <tr key={i}>
                        <td colSpan={9} className="px-4 py-4">
                          <div className="h-5 rounded bg-[#F1F5F9] animate-pulse" />
                        </td>
                      </tr>
                    ))
                  ) : filteredCandidates.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="px-6 py-14 text-center">
                        <p className="text-sm font-medium text-[#0F172A]">
                          {candidates.length === 0
                            ? 'No candidates uploaded yet'
                            : 'No matching candidates'}
                        </p>
                        <p className="mt-1 text-xs text-slate-500">
                          {candidates.length === 0
                            ? 'Upload PDF/DOCX resumes above or load the sample batch to see ranked results.'
                            : 'Try clearing your search filter or switching to All Candidates.'}
                        </p>
                      </td>
                    </tr>
                  ) : (
                    filteredCandidates.map((c, idx) => {
                      const analysis = c.latest_analysis;
                      const exp =
                        analysis?.evidence.experience_years_detected ??
                        c.extracted_data?.total_experience_years;
                      const matchedCount = analysis?.matched_skills.length ?? 0;
                      const totalReq = selectedJob?.required_skills.length ?? 0;
                      const isCompared = compareIds.includes(c.id);

                      return (
                        <tr
                          key={c.id}
                          onClick={() => setDrawerCandidateId(c.id)}
                          className="hover:bg-[#F1F5F9]/70 transition-colors cursor-pointer"
                        >
                          <td
                            className="px-4 py-3.5"
                            onClick={(e) => {
                              e.stopPropagation();
                            }}
                          >
                            <input
                              type="checkbox"
                              checked={isCompared}
                              onChange={() => toggleCompare(c.id)}
                              aria-label={`Select ${c.name} for comparison`}
                              className="h-4 w-4 rounded border-slate-300 text-[#4F46E5] focus:ring-[#4F46E5]"
                            />
                          </td>
                          <td className="px-3 py-3.5 font-mono text-xs text-slate-500 tabular-nums">
                            {analysis ? `#${idx + 1}` : '—'}
                          </td>
                          <td className="px-4 py-3.5">
                            <div className="font-medium text-[#0F172A] flex items-center gap-1.5 flex-wrap">
                              <span>{c.name}</span>
                              {c.is_sample && (
                                <span className="text-[10px] font-semibold text-[#4F46E5] bg-[#EEF2FF] px-1.5 py-0.5 rounded">
                                  DEMO
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-slate-500 truncate max-w-[240px]">
                              {c.email || c.file_name}
                            </div>
                          </td>
                          <td className="px-4 py-3.5 text-xs text-slate-700 tabular-nums whitespace-nowrap">
                            {typeof exp === 'number' ? `${exp} yrs` : 'Not specified'}
                          </td>
                          <td className="px-4 py-3.5 text-xs text-slate-700 tabular-nums whitespace-nowrap">
                            {analysis
                              ? totalReq > 0
                                ? `${matchedCount}/${totalReq} required`
                                : `${matchedCount} matched`
                              : 'Pending'}
                          </td>
                          <td className="px-4 py-3.5 text-right font-mono font-semibold tabular-nums text-[#0F172A]">
                            {analysis ? `${Math.round(analysis.overall_score)}%` : '—'}
                          </td>
                          <td className="px-4 py-3.5">
                            {analysis ? (
                              <RecommendationBadge
                                recommendation={analysis.recommendation}
                                compact
                              />
                            ) : (
                              <span className="text-xs text-slate-400">Pending analysis</span>
                            )}
                          </td>
                          <td className="px-4 py-3.5 text-xs text-slate-600 whitespace-nowrap">
                            {c.processing_status === 'failed' ? (
                              <span
                                className="text-[#991B1B] font-medium"
                                title={c.error_message || undefined}
                              >
                                Failed
                              </span>
                            ) : c.processing_status === 'analyzing' ? (
                              isCandidateStaleAnalyzing(c) && !analyzing ? (
                                <span className="text-[#92400E] font-medium">
                                  Interrupted
                                </span>
                              ) : (
                                'Analyzing...'
                              )
                            ) : (
                              c.current_stage
                            )}
                          </td>
                          <td
                            className="px-4 py-3.5 text-right whitespace-nowrap"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {c.processing_status === 'failed' ||
                            (!analyzing && isCandidateStaleAnalyzing(c)) ? (
                              <button
                                type="button"
                                onClick={() => void handleRetrySingle(c)}
                                className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md border border-[#FECACA] bg-[#FEF2F2] text-xs font-medium text-[#991B1B]"
                              >
                                <RefreshCw className="h-3 w-3" />
                                Retry
                              </button>
                            ) : [
                                'Shortlisted',
                                'Interview',
                                'Interview Scheduled',
                                'Interview Completed',
                                'Selected',
                              ].includes(c.current_stage) ? (
                              <span className="inline-flex items-center gap-1 text-xs font-medium text-[#065F46]">
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                {c.current_stage}
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => void handleQuickShortlist(c)}
                                className="h-7 px-2.5 rounded-md border border-[#E2E8F0] bg-[#FFFFFF] hover:bg-[#EEF2FF] hover:border-[#C7D2FE] hover:text-[#4F46E5] text-xs font-medium text-slate-700 transition-colors"
                              >
                                Shortlist
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* Confirm Delete Job Modal */}
      {deleteJobModalOpen && selectedJob && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => !deletingJob && setDeleteJobModalOpen(false)}
          />
          <div className="relative z-10 w-full max-w-md bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl shadow-xl p-6 space-y-4">
            <h3 className="text-base font-semibold text-[#0F172A]">Delete job opening?</h3>
            <p className="text-sm text-slate-600 leading-relaxed">
              This will permanently delete <strong>{selectedJob.title}</strong> along with{' '}
              <strong>{candidates.length}</strong> candidate record(s), analyses, notes, and stored resume files for this job.
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={deletingJob}
                onClick={() => setDeleteJobModalOpen(false)}
                className="h-9 px-4 rounded-lg border border-[#E2E8F0] text-xs font-medium text-slate-700 hover:bg-[#F1F5F9]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingJob}
                onClick={() => void handleConfirmDeleteJob()}
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-xs font-medium disabled:opacity-60"
              >
                {deletingJob && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {deletingJob ? 'Deleting...' : 'Delete Job'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Reset Demo Data Modal */}
      {resetDemoModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => !resettingDemo && setResetDemoModalOpen(false)}
          />
          <div className="relative z-10 w-full max-w-md bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl shadow-xl p-6 space-y-4">
            <h3 className="text-base font-semibold text-[#0F172A]">Reset sample demo data?</h3>
            <p className="text-sm text-slate-600 leading-relaxed">
              This removes only records marked as <strong>[DEMO]</strong> (sample job, sample PDF resumes, sample batches, and their analyses). Your own real job openings and candidates will not be touched.
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={resettingDemo}
                onClick={() => setResetDemoModalOpen(false)}
                className="h-9 px-4 rounded-lg border border-[#E2E8F0] text-xs font-medium text-slate-700 hover:bg-[#F1F5F9]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={resettingDemo}
                onClick={() => void handleConfirmResetDemo()}
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-xs font-medium disabled:opacity-60"
              >
                {resettingDemo && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {resettingDemo ? 'Removing...' : 'Remove Demo Data'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Candidate Detail Slide-Over Drawer */}
      <CandidateDrawer
        candidateId={drawerCandidateId}
        onClose={() => setDrawerCandidateId(null)}
        onUpdated={() => void fetchCandidates()}
        onToggleCompare={toggleCompare}
        isSelectedForCompare={drawerCandidateId ? compareIds.includes(drawerCandidateId) : false}
      />

      {/* Side-by-side Candidate Comparison */}
      <CandidateCompareModal
        candidateIds={compareIds}
        open={compareOpen}
        onClose={() => setCompareOpen(false)}
        onRemove={(id) => {
          const next = compareIds.filter((x) => x !== id);
          setCompareIds(next);
          if (next.length < 2) setCompareOpen(false);
        }}
      />

      {/* Job Create / Edit Modal */}
      <JobModal
        key={editingJob?.id || (jobModalOpen ? 'new' : 'closed')}
        open={jobModalOpen}
        editingJob={editingJob}
        defaultWeights={profile?.default_scoring_weights}
        defaultThresholds={profile?.default_score_thresholds}
        defaultCompanyName={profile?.company_name}
        onClose={() => setJobModalOpen(false)}
        onSaved={async (saved) => {
          await onRefreshJobs();
          onSelectJob(saved.id);
          await fetchCandidates();
        }}
      />
    </div>
  );
}
