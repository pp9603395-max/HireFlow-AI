import { GitCompare, Loader2, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { RecommendationBadge } from '../components/RecommendationBadge';
import { StageBadge } from '../components/StageBadge';
import { useToast } from '../components/Toast';
import { apiFetch } from '../lib/api';
import type { Candidate, Job } from '../types';

const SERIES_COLORS = ['#4F46E5', '#10B981', '#F59E0B', '#0EA5E9'];

export function ComparisonPage({ refreshToken }: { refreshToken: number }) {
  const { notify } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const [jobs, setJobs] = useState<Job[]>([]);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [jobFilter, setJobFilter] = useState('all');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [jobsData, candsData] = await Promise.all([
        apiFetch<Job[]>('/api/jobs'),
        apiFetch<Candidate[]>('/api/candidates'),
      ]);
      setJobs(jobsData || []);
      setCandidates(candsData || []);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load candidates for comparison.', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void load();
  }, [load, refreshToken]);

  useEffect(() => {
    const paramIds = searchParams.get('ids');
    if (paramIds) {
      const list = paramIds
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 4);
      setSelectedIds(list);
    }
  }, [searchParams]);

  const pool = useMemo(() => {
    return candidates.filter((c) => jobFilter === 'all' || c.job_id === jobFilter);
  }, [candidates, jobFilter]);

  const selected = useMemo(
    () => selectedIds.map((id) => candidates.find((c) => c.id === id)).filter(Boolean) as Candidate[],
    [selectedIds, candidates]
  );

  function toggleId(id: string) {
    setSelectedIds((prev) => {
      const next = prev.includes(id)
        ? prev.filter((x) => x !== id)
        : prev.length < 4
        ? [...prev, id]
        : prev;
      if (next.length === prev.length && !prev.includes(id)) {
        notify('You can compare up to 4 candidates at a time.', 'info');
      }
      if (next.length > 0) setSearchParams({ ids: next.join(',') }, { replace: true });
      else setSearchParams({}, { replace: true });
      return next;
    });
  }

  const chartData = useMemo(() => {
    const metrics = [
      { key: 'overall_score', label: 'Overall' },
      { key: 'skill_score', label: 'Skills' },
      { key: 'experience_score', label: 'Experience' },
      { key: 'project_score', label: 'Projects' },
      { key: 'education_score', label: 'Education' },
      { key: 'preferred_skill_score', label: 'Preferred' },
    ] as const;
    return metrics.map((m) => {
      const row: Record<string, string | number> = { metric: m.label };
      selected.forEach((c) => {
        row[c.id] = Math.round(Number(c.latest_analysis?.[m.key] ?? 0));
      });
      return row;
    });
  }, [selected]);

  if (loading) {
    return (
      <div className="p-16 flex items-center justify-center gap-2 text-xs text-slate-500">
        <Loader2 className="h-4 w-4 animate-spin text-[#4F46E5]" />
        Loading candidate pool...
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#0F172A]">Candidate Comparison</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Select 2–4 candidates to compare scores, verified skills, projects, and hiring evidence side by side.
          </p>
        </div>
        <select
          value={jobFilter}
          onChange={(e) => setJobFilter(e.target.value)}
          className="h-9 px-3 rounded-lg border border-[#E2E8F0] bg-white text-xs text-slate-700 self-start sm:self-auto"
        >
          <option value="all">All Job Openings</option>
          {jobs.map((j) => (
            <option key={j.id} value={j.id}>
              {j.title}
            </option>
          ))}
        </select>
      </div>

      {/* Selector Chips */}
      <div className="rounded-xl border border-[#E2E8F0] bg-white p-4 space-y-3">
        <div className="flex items-center justify-between text-xs">
          <span className="font-medium text-[#0F172A]">
            Select candidates ({selected.length}/4 selected)
          </span>
          {selected.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setSelectedIds([]);
                setSearchParams({}, { replace: true });
              }}
              className="text-slate-500 hover:text-[#0F172A]"
            >
              Clear selection
            </button>
          )}
        </div>
        {pool.length === 0 ? (
          <p className="text-xs text-slate-500">No candidates available for this filter.</p>
        ) : (
          <div className="flex flex-wrap gap-2 max-h-40 overflow-y-auto">
            {pool.map((c) => {
              const active = selectedIds.includes(c.id);
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => toggleId(c.id)}
                  className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs transition-colors ${
                    active
                      ? 'border-[#4F46E5] bg-[#EEF2FF] text-[#4F46E5] font-medium'
                      : 'border-[#E2E8F0] bg-[#F8FAFC] text-slate-700 hover:bg-[#F1F5F9]'
                  }`}
                >
                  <span>{c.name}</span>
                  {c.latest_analysis && (
                    <span className="font-mono tabular-nums opacity-80">
                      {Math.round(c.latest_analysis.overall_score)}%
                    </span>
                  )}
                  {active && <X className="h-3 w-3" />}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {selected.length < 2 ? (
        <div className="rounded-xl border border-[#E2E8F0] bg-white p-12 text-center">
          <GitCompare className="h-6 w-6 text-slate-300 mx-auto mb-2" />
          <p className="text-sm font-medium text-[#0F172A]">Select at least 2 candidates to compare</p>
          <p className="text-xs text-slate-500 mt-1">
            Use the selector above to add up to 4 profiles into the comparison matrix.
          </p>
        </div>
      ) : (
        <>
          {/* Visual Grouped Bar Chart */}
          <div className="rounded-xl border border-[#E2E8F0] bg-white p-5">
            <h2 className="text-sm font-semibold text-[#0F172A] mb-4">Weighted Score Comparison</h2>
            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} margin={{ top: 8, right: 16, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#F1F5F9" vertical={false} />
                  <XAxis dataKey="metric" tick={{ fontSize: 11, fill: '#475569' }} />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#64748B' }} />
                  <Tooltip contentStyle={{ fontSize: 12, borderRadius: 8, border: '1px solid #E2E8F0' }} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  {selected.map((c, idx) => (
                    <Bar
                      key={c.id}
                      dataKey={c.id}
                      name={c.name}
                      fill={SERIES_COLORS[idx % SERIES_COLORS.length]}
                      radius={[4, 4, 0, 0]}
                      maxBarSize={32}
                    />
                  ))}
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Side-by-side matrix */}
          <div className="rounded-xl border border-[#E2E8F0] bg-white overflow-x-auto">
            <table className="w-full min-w-[720px] text-xs border-collapse">
              <thead>
                <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-left">
                  <th className="px-4 py-3 font-medium text-slate-500 w-44">Criterion</th>
                  {selected.map((c) => (
                    <th key={c.id} className="px-4 py-3 font-semibold text-[#0F172A]">
                      <div>{c.name}</div>
                      <div className="text-[11px] font-normal text-slate-500">{c.email || c.file_name}</div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F9] align-top">
                <tr>
                  <td className="px-4 py-3 font-medium text-slate-600">Recommendation</td>
                  {selected.map((c) => (
                    <td key={c.id} className="px-4 py-3">
                      {c.latest_analysis ? (
                        <RecommendationBadge recommendation={c.latest_analysis.recommendation} />
                      ) : (
                        <span className="text-slate-400">Not analyzed</span>
                      )}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="px-4 py-3 font-medium text-slate-600">Pipeline Stage</td>
                  {selected.map((c) => (
                    <td key={c.id} className="px-4 py-3">
                      <StageBadge stage={c.current_stage} />
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="px-4 py-3 font-medium text-slate-600">Overall Score</td>
                  {selected.map((c) => (
                    <td key={c.id} className="px-4 py-3 font-mono text-base font-semibold text-[#0F172A] tabular-nums">
                      {c.latest_analysis ? `${Math.round(c.latest_analysis.overall_score)}%` : '—'}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="px-4 py-3 font-medium text-slate-600">Experience Detected</td>
                  {selected.map((c) => (
                    <td key={c.id} className="px-4 py-3 text-slate-700 tabular-nums">
                      {c.extracted_data?.total_experience_years != null
                        ? `${c.extracted_data.total_experience_years} yr(s)`
                        : 'Unspecified'}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="px-4 py-3 font-medium text-slate-600">Matched Skills</td>
                  {selected.map((c) => (
                    <td key={c.id} className="px-4 py-3 text-emerald-800">
                      {(c.latest_analysis?.matched_skills || []).map((s) => s.skill).join(', ') || '—'}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="px-4 py-3 font-medium text-slate-600">Missing Skills</td>
                  {selected.map((c) => (
                    <td key={c.id} className="px-4 py-3 text-red-700">
                      {(c.latest_analysis?.missing_skills || []).map((s) => s.skill).join(', ') || 'None detected'}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="px-4 py-3 font-medium text-slate-600">Key Strengths</td>
                  {selected.map((c) => (
                    <td key={c.id} className="px-4 py-3 space-y-1">
                      {(c.latest_analysis?.strengths || []).slice(0, 3).map((st, idx) => (
                        <div key={idx} className="text-slate-700">
                          <span className="font-medium">{st.title}:</span> {st.evidence}
                        </div>
                      ))}
                      {(!c.latest_analysis?.strengths || c.latest_analysis.strengths.length === 0) && '—'}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="px-4 py-3 font-medium text-slate-600">Certifications</td>
                  {selected.map((c) => (
                    <td key={c.id} className="px-4 py-3 text-slate-700">
                      {(c.extracted_data?.certifications || []).join(', ') || 'None listed'}
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
