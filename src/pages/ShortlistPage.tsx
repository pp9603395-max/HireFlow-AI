import {
  Calendar,
  Columns3,
  List,
  Loader2,
  Search,
  Star,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type DragEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { CandidateDrawer } from '../components/CandidateDrawer';
import { RecommendationBadge } from '../components/RecommendationBadge';
import { StageBadge } from '../components/StageBadge';
import { useToast } from '../components/Toast';
import { apiFetch, formatRelativeDate } from '../lib/api';
import {
  RECRUITMENT_STAGES,
  normalizeStage,
  type Candidate,
  type Job,
  type RecruitmentStage,
} from '../types';

interface ShortlistPageProps {
  refreshToken: number;
  onDataChanged: () => void;
}

export function ShortlistPage({ refreshToken, onDataChanged }: ShortlistPageProps) {
  const { notify } = useToast();
  const navigate = useNavigate();

  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState<'board' | 'table'>('board');
  const [jobFilter, setJobFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [activeCandidateId, setActiveCandidateId] = useState<string | null>(null);

  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dragOverStage, setDragOverStage] = useState<RecruitmentStage | null>(null);
  const [rejectTarget, setRejectTarget] = useState<Candidate | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [candsData, jobsData] = await Promise.all([
        apiFetch<Candidate[]>('/api/candidates'),
        apiFetch<Job[]>('/api/jobs'),
      ]);
      setCandidates(candsData || []);
      setJobs(jobsData || []);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load pipeline.', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadData();
  }, [loadData, refreshToken]);

  const jobMap = useMemo(() => new Map(jobs.map((j) => [j.id, j.title])), [jobs]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return candidates.filter((c) => {
      if (jobFilter !== 'all' && c.job_id !== jobFilter) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        (c.email || '').toLowerCase().includes(q) ||
        (jobMap.get(c.job_id) || '').toLowerCase().includes(q)
      );
    });
  }, [candidates, jobFilter, search, jobMap]);

  async function moveStage(candidate: Candidate, targetStage: RecruitmentStage, reason?: string) {
    if (normalizeStage(candidate.current_stage) === targetStage) return;
    if (targetStage === 'Rejected' && reason === undefined) {
      setRejectTarget(candidate);
      setRejectionReason('');
      return;
    }

    setUpdatingId(candidate.id);
    // Optimistic update
    setCandidates((prev) =>
      prev.map((c) =>
        c.id === candidate.id
          ? { ...c, current_stage: targetStage, rejection_reason: reason || c.rejection_reason }
          : c
      )
    );
    try {
      await apiFetch(`/api/candidates/${candidate.id}/status`, {
        method: 'PUT',
        body: JSON.stringify({
          status: targetStage,
          notes: reason ? `Rejected: ${reason}` : `Moved to ${targetStage}`,
          rejection_reason: reason || undefined,
        }),
      });
      notify(`${candidate.name} moved to ${targetStage}.`, 'success');
      onDataChanged();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update stage.', 'error');
      void loadData();
    } finally {
      setUpdatingId(null);
    }
  }

  function handleDragStart(e: DragEvent<HTMLDivElement>, id: string) {
    setDraggedId(id);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', id);
  }

  function handleDropOnStage(e: DragEvent<HTMLDivElement>, stage: RecruitmentStage) {
    e.preventDefault();
    const id = draggedId || e.dataTransfer.getData('text/plain');
    setDraggedId(null);
    setDragOverStage(null);
    const candidate = candidates.find((c) => c.id === id);
    if (candidate) {
      void moveStage(candidate, stage);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#0F172A]">Shortlist & Pipeline</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Drag candidates across all 7 hiring stages or switch to table view for rapid triage.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-lg border border-[#E2E8F0] bg-white p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('board')}
              className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-md text-xs font-medium ${
                viewMode === 'board' ? 'bg-[#EEF2FF] text-[#4F46E5]' : 'text-slate-600 hover:text-[#0F172A]'
              }`}
            >
              <Columns3 className="h-3.5 w-3.5" />
              Board
            </button>
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-md text-xs font-medium ${
                viewMode === 'table' ? 'bg-[#EEF2FF] text-[#4F46E5]' : 'text-slate-600 hover:text-[#0F172A]'
              }`}
            >
              <List className="h-3.5 w-3.5" />
              Table
            </button>
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[200px] max-w-sm">
          <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter candidates..."
            className="w-full h-9 pl-9 pr-3 rounded-lg border border-[#E2E8F0] bg-white text-xs"
          />
        </div>
        <select
          value={jobFilter}
          onChange={(e) => setJobFilter(e.target.value)}
          className="h-9 px-3 rounded-lg border border-[#E2E8F0] bg-white text-xs text-slate-700"
        >
          <option value="all">All Job Openings</option>
          {jobs.map((j) => (
            <option key={j.id} value={j.id}>
              {j.title}
            </option>
          ))}
        </select>
      </div>

      {loading ? (
        <div className="p-16 flex items-center justify-center gap-2 text-xs text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin text-[#4F46E5]" />
          Loading recruitment pipeline...
        </div>
      ) : viewMode === 'board' ? (
        <div className="overflow-x-auto pb-3">
          <div className="flex gap-3 min-w-max">
            {RECRUITMENT_STAGES.map((stage) => {
              const items = filtered.filter((c) => normalizeStage(c.current_stage) === stage);
              const isOver = dragOverStage === stage;
              return (
                <div
                  key={stage}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragOverStage(stage);
                  }}
                  onDragLeave={() => setDragOverStage(null)}
                  onDrop={(e) => handleDropOnStage(e, stage)}
                  className={`w-[258px] shrink-0 rounded-xl border transition-colors flex flex-col max-h-[70vh] ${
                    isOver ? 'border-[#4F46E5] bg-[#EEF2FF]/60' : 'border-[#E2E8F0] bg-[#F1F5F9]/70'
                  }`}
                >
                  <div className="px-3 py-2.5 border-b border-[#E2E8F0] flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#0F172A] truncate">{stage}</span>
                    <span className="text-[11px] font-mono font-semibold text-slate-500 tabular-nums">
                      {items.length}
                    </span>
                  </div>

                  <div className="flex-1 overflow-y-auto p-2 space-y-2">
                    {items.length === 0 ? (
                      <div className="py-8 px-2 text-center text-[11px] text-slate-400 border border-dashed border-[#CBD5E1] rounded-lg">
                        Drop candidate here
                      </div>
                    ) : (
                      items.map((c) => (
                        <div
                          key={c.id}
                          draggable
                          onDragStart={(e) => handleDragStart(e, c.id)}
                          onClick={() => setActiveCandidateId(c.id)}
                          className={`rounded-lg border border-[#E2E8F0] bg-white p-3 cursor-grab active:cursor-grabbing hover:border-[#C7D2FE] transition-colors space-y-2 ${
                            updatingId === c.id ? 'opacity-60' : ''
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-[#0F172A] truncate">{c.name}</div>
                              <div className="text-[11px] text-slate-500 truncate">
                                {jobMap.get(c.job_id) || 'Job Opening'}
                              </div>
                            </div>
                            {c.latest_analysis && (
                              <span className="text-xs font-mono font-semibold text-[#0F172A] tabular-nums shrink-0">
                                {Math.round(c.latest_analysis.overall_score)}%
                              </span>
                            )}
                          </div>

                          <div className="flex items-center justify-between gap-2">
                            {c.latest_analysis ? (
                              <RecommendationBadge recommendation={c.latest_analysis.recommendation} />
                            ) : (
                              <span className="text-[11px] text-slate-400">Not analyzed</span>
                            )}
                            <span className="text-[10px] text-slate-400 tabular-nums">
                              {formatRelativeDate(c.updated_at || c.created_at)}
                            </span>
                          </div>

                          {stage === 'Shortlisted' && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                navigate(`/interviews?schedule=${c.id}`);
                              }}
                              className="w-full inline-flex items-center justify-center gap-1 h-7 rounded border border-[#E2E8F0] bg-[#F8FAFC] hover:bg-[#EEF2FF] text-[11px] font-medium text-slate-700 hover:text-[#4F46E5]"
                            >
                              <Calendar className="h-3 w-3" />
                              Schedule Interview
                            </button>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-[#E2E8F0] bg-white overflow-x-auto">
          {filtered.length === 0 ? (
            <div className="p-12 text-center">
              <Star className="h-6 w-6 text-slate-300 mx-auto mb-2" />
              <p className="text-sm font-medium text-[#0F172A]">No candidates in pipeline</p>
            </div>
          ) : (
            <table className="w-full min-w-[760px] text-xs border-collapse">
              <thead>
                <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-left text-slate-500">
                  <th className="px-4 py-3 font-medium">Candidate</th>
                  <th className="px-4 py-3 font-medium">Job Opening</th>
                  <th className="px-4 py-3 font-medium text-right">Score</th>
                  <th className="px-4 py-3 font-medium">Fit</th>
                  <th className="px-4 py-3 font-medium">Stage</th>
                  <th className="px-4 py-3 font-medium text-right">Change Stage</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F9]">
                {filtered.map((c) => (
                  <tr
                    key={c.id}
                    onClick={() => setActiveCandidateId(c.id)}
                    className="hover:bg-[#F8FAFC] cursor-pointer"
                  >
                    <td className="px-4 py-3 font-medium text-[#0F172A]">{c.name}</td>
                    <td className="px-4 py-3 text-slate-600">{jobMap.get(c.job_id) || '—'}</td>
                    <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums">
                      {c.latest_analysis ? `${Math.round(c.latest_analysis.overall_score)}%` : '—'}
                    </td>
                    <td className="px-4 py-3">
                      {c.latest_analysis ? (
                        <RecommendationBadge recommendation={c.latest_analysis.recommendation} />
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <StageBadge stage={c.current_stage} />
                    </td>
                    <td className="px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                      <select
                        value={normalizeStage(c.current_stage)}
                        disabled={updatingId === c.id}
                        onChange={(e) => void moveStage(c, e.target.value as RecruitmentStage)}
                        className="h-8 px-2 rounded-md border border-[#E2E8F0] bg-white text-xs text-slate-700"
                      >
                        {RECRUITMENT_STAGES.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {activeCandidateId && (
        <CandidateDrawer
          candidateId={activeCandidateId}
          onClose={() => setActiveCandidateId(null)}
          onChanged={() => {
            void loadData();
            onDataChanged();
          }}
        />
      )}

      {rejectTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="fixed inset-0 bg-slate-900/40" onClick={() => setRejectTarget(null)} />
          <div className="relative z-10 w-full max-w-md rounded-xl border border-[#E2E8F0] bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-[#0F172A]">Reject {rejectTarget.name}</h3>
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                className="p-1 rounded text-slate-400 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Rejection reason (internal record, optional)
              </label>
              <textarea
                rows={3}
                value={rejectionReason}
                onChange={(e) => setRejectionReason(e.target.value)}
                placeholder="e.g., Insufficient production backend experience for role requirements."
                className="w-full p-2.5 rounded-lg border border-[#E2E8F0] text-xs"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                className="h-9 px-4 rounded-lg border border-[#E2E8F0] text-xs font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = rejectTarget;
                  const reason = rejectionReason.trim();
                  setRejectTarget(null);
                  void moveStage(target, 'Rejected', reason);
                }}
                className="h-9 px-4 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-medium"
              >
                Confirm Rejection
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
