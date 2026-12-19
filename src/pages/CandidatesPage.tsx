import { Download, GitCompare, Loader2, Search, Users } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { CandidateDrawer } from '../components/CandidateDrawer';
import { RecommendationBadge } from '../components/RecommendationBadge';
import { StageBadge } from '../components/StageBadge';
import { useToast } from '../components/Toast';
import { apiFetch, exportToCsv, formatRelativeDate } from '../lib/api';
import {
  RECRUITMENT_STAGES,
  normalizeStage,
  type Candidate,
  type Job,
  type RecommendationLabel,
} from '../types';

interface CandidatesPageProps {
  refreshToken: number;
  onDataChanged: () => void;
}

export function CandidatesPage({ refreshToken, onDataChanged }: CandidatesPageProps) {
  const { notify } = useToast();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState('');
  const [jobFilter, setJobFilter] = useState('all');
  const [stageFilter, setStageFilter] = useState('all');
  const [recFilter, setRecFilter] = useState<'all' | RecommendationLabel>('all');
  const [sortBy, setSortBy] = useState<'score' | 'recent' | 'name'>('score');

  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [activeCandidateId, setActiveCandidateId] = useState<string | null>(null);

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
      notify(err instanceof Error ? err.message : 'Failed to load candidates.', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadData();
  }, [loadData, refreshToken]);

  useEffect(() => {
    const openId = searchParams.get('open');
    if (openId) {
      setActiveCandidateId(openId);
      searchParams.delete('open');
      setSearchParams(searchParams, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const jobMap = useMemo(() => new Map(jobs.map((j) => [j.id, j.title])), [jobs]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return candidates
      .filter((c) => {
        if (jobFilter !== 'all' && c.job_id !== jobFilter) return false;
        if (stageFilter !== 'all' && normalizeStage(c.current_stage) !== stageFilter) return false;
        if (recFilter !== 'all' && c.latest_analysis?.recommendation !== recFilter) return false;
        if (!q) return true;
        const skills = [
          ...(c.extracted_data?.technical_skills || []),
          ...(c.extracted_data?.programming_languages || []),
          ...(c.extracted_data?.frameworks_and_tools || []),
        ];
        return (
          c.name.toLowerCase().includes(q) ||
          (c.email || '').toLowerCase().includes(q) ||
          (jobMap.get(c.job_id) || '').toLowerCase().includes(q) ||
          skills.some((s) => s.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => {
        if (sortBy === 'score') {
          return (b.latest_analysis?.overall_score ?? -1) - (a.latest_analysis?.overall_score ?? -1);
        }
        if (sortBy === 'name') {
          return a.name.localeCompare(b.name);
        }
        return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
      });
  }, [candidates, jobFilter, stageFilter, recFilter, search, sortBy, jobMap]);

  function toggleCompare(id: string) {
    setCompareIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= 4) {
        notify('Select up to 4 candidates to compare.', 'info');
        return prev;
      }
      return [...prev, id];
    });
  }

  function handleExportCsv() {
    exportToCsv(
      `hireflow-candidates-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Name', 'Email', 'Phone', 'Job Opening', 'Stage', 'Overall Score', 'Recommendation', 'Uploaded'],
      filtered.map((c) => [
        c.name,
        c.email || '',
        c.phone || '',
        jobMap.get(c.job_id) || '',
        normalizeStage(c.current_stage),
        c.latest_analysis?.overall_score ?? '',
        c.latest_analysis?.recommendation ?? '',
        c.created_at,
      ])
    );
    notify(`Exported ${filtered.length} candidate(s) to CSV.`, 'success');
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#0F172A]">Candidates</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Search, filter, compare, and inspect extracted profiles across all job openings.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {compareIds.length >= 2 && (
            <button
              type="button"
              onClick={() => navigate(`/comparison?ids=${compareIds.join(',')}`)}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white text-xs font-medium"
            >
              <GitCompare className="h-3.5 w-3.5" />
              Compare ({compareIds.length})
            </button>
          )}
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filtered.length === 0}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] text-slate-700 text-xs font-medium disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name, email, skill, job..."
            className="w-full h-9 pl-9 pr-3 rounded-lg border border-[#E2E8F0] bg-white text-xs"
          />
        </div>

        <select
          value={jobFilter}
          onChange={(e) => setJobFilter(e.target.value)}
          className="h-9 px-3 rounded-lg border border-[#E2E8F0] bg-white text-xs text-slate-700"
        >
          <option value="all">All Jobs</option>
          {jobs.map((j) => (
            <option key={j.id} value={j.id}>
              {j.title}
            </option>
          ))}
        </select>

        <select
          value={stageFilter}
          onChange={(e) => setStageFilter(e.target.value)}
          className="h-9 px-3 rounded-lg border border-[#E2E8F0] bg-white text-xs text-slate-700"
        >
          <option value="all">All Stages</option>
          {RECRUITMENT_STAGES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>

        <select
          value={recFilter}
          onChange={(e) => setRecFilter(e.target.value as 'all' | RecommendationLabel)}
          className="h-9 px-3 rounded-lg border border-[#E2E8F0] bg-white text-xs text-slate-700"
        >
          <option value="all">All Recommendations</option>
          <option value="Strong Fit">Strong Fit</option>
          <option value="Potential">Potential</option>
          <option value="Skip">Skip</option>
        </select>

        <select
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as 'score' | 'recent' | 'name')}
          className="h-9 px-3 rounded-lg border border-[#E2E8F0] bg-white text-xs text-slate-700"
        >
          <option value="score">Sort: Highest Score</option>
          <option value="recent">Sort: Most Recent</option>
          <option value="name">Sort: Name (A–Z)</option>
        </select>
      </div>

      {/* Table */}
      <div className="rounded-xl border border-[#E2E8F0] bg-white overflow-hidden">
        {loading ? (
          <div className="p-12 flex items-center justify-center gap-2 text-xs text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin text-[#4F46E5]" />
            Loading candidates...
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-12 text-center">
            <Users className="h-6 w-6 text-slate-300 mx-auto mb-2" />
            <p className="text-sm font-medium text-[#0F172A]">No matching candidates</p>
            <p className="text-xs text-slate-500 mt-1">
              Upload resumes in the Resume Screener or adjust your active filters.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] text-xs border-collapse">
              <thead>
                <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-left text-slate-500">
                  <th className="w-10 px-4 py-3">
                    <span className="sr-only">Compare</span>
                  </th>
                  <th className="px-4 py-3 font-medium">Candidate</th>
                  <th className="px-4 py-3 font-medium">Job Opening</th>
                  <th className="px-4 py-3 font-medium text-right">Score</th>
                  <th className="px-4 py-3 font-medium">Fit</th>
                  <th className="px-4 py-3 font-medium">Stage</th>
                  <th className="px-4 py-3 font-medium text-right">Added</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F9]">
                {filtered.map((c) => {
                  const checked = compareIds.includes(c.id);
                  return (
                    <tr
                      key={c.id}
                      onClick={() => setActiveCandidateId(c.id)}
                      className="hover:bg-[#F8FAFC] cursor-pointer transition-colors"
                    >
                      <td
                        className="px-4 py-3"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleCompare(c.id);
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => undefined}
                          aria-label={`Select ${c.name} for comparison`}
                          className="rounded border-slate-300 text-[#4F46E5] focus:ring-[#4F46E5]"
                        />
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-[#0F172A]">{c.name}</div>
                        <div className="text-[11px] text-slate-500 truncate max-w-[260px]">
                          {c.email || c.file_name}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-slate-600">{jobMap.get(c.job_id) || '—'}</td>
                      <td className="px-4 py-3 text-right font-mono font-semibold text-[#0F172A] tabular-nums">
                        {c.latest_analysis ? `${Math.round(c.latest_analysis.overall_score)}%` : '—'}
                      </td>
                      <td className="px-4 py-3">
                        {c.latest_analysis ? (
                          <RecommendationBadge recommendation={c.latest_analysis.recommendation} />
                        ) : (
                          <span className="text-slate-400">Pending</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <StageBadge stage={c.current_stage} />
                      </td>
                      <td className="px-4 py-3 text-right text-slate-500 tabular-nums whitespace-nowrap">
                        {formatRelativeDate(c.created_at)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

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
    </div>
  );
}
