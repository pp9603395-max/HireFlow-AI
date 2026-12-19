import {
  AlertCircle,
  ArrowRight,
  Briefcase,
  Calendar,
  CheckCircle2,
  FileSearch,
  FlaskConical,
  Loader2,
  Plus,
  Star,
  TrendingUp,
  Users,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { RecommendationBadge } from '../components/RecommendationBadge';
import { JobStatusLabel, StageBadge } from '../components/StageBadge';
import { apiFetch, formatRelativeDate } from '../lib/api';
import type { DashboardAnalytics, Job } from '../types';

interface OverviewPageProps {
  refreshToken: number;
  onLoadSample: () => Promise<void>;
  loadingSample: boolean;
}

export function OverviewPage({ refreshToken, onLoadSample, loadingSample }: OverviewPageProps) {
  const navigate = useNavigate();
  const [jobs, setJobs] = useState<Job[]>([]);
  const [selectedJobId, setSelectedJobId] = useState('');
  const [range, setRange] = useState<'7d' | '30d' | '90d' | 'all'>('all');
  const [analytics, setAnalytics] = useState<DashboardAnalytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (selectedJobId) params.set('jobId', selectedJobId);
      params.set('range', range);

      const [jobsData, analyticsData] = await Promise.all([
        apiFetch<Job[]>('/api/jobs'),
        apiFetch<DashboardAnalytics>(`/api/dashboard/analytics?${params.toString()}`),
      ]);
      setJobs(jobsData || []);
      setAnalytics(analyticsData);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load dashboard overview.');
    } finally {
      setLoading(false);
    }
  }, [selectedJobId, range]);

  useEffect(() => {
    void loadData();
  }, [loadData, refreshToken]);

  const scoreColors = ['#94A3B8', '#F59E0B', '#6366F1', '#10B981'];

  if (loading && !analytics) {
    return (
      <div className="flex items-center justify-center py-24 text-sm text-slate-500 gap-2">
        <Loader2 className="h-4 w-4 animate-spin text-[#4F46E5]" />
        Loading recruitment command center...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#0F172A]">Overview</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Live recruitment metrics sourced directly from your workspace records.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedJobId}
            onChange={(e) => setSelectedJobId(e.target.value)}
            aria-label="Filter by job opening"
            className="h-9 px-3 rounded-lg border border-[#E2E8F0] bg-white text-xs text-slate-700"
          >
            <option value="">All Job Openings</option>
            {jobs.map((j) => (
              <option key={j.id} value={j.id}>
                {j.title}
              </option>
            ))}
          </select>

          <select
            value={range}
            onChange={(e) => setRange(e.target.value as '7d' | '30d' | '90d' | 'all')}
            aria-label="Filter by date range"
            className="h-9 px-3 rounded-lg border border-[#E2E8F0] bg-white text-xs text-slate-700"
          >
            <option value="all">All Time</option>
            <option value="7d">Last 7 Days</option>
            <option value="30d">Last 30 Days</option>
            <option value="90d">Last 90 Days</option>
          </select>

          <button
            type="button"
            onClick={() => navigate('/jobs?create=1')}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white text-xs font-medium transition-colors"
          >
            <Plus className="h-3.5 w-3.5" />
            New Job
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800 flex items-start gap-2">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {/* Onboarding empty state when workspace has no jobs */}
      {analytics && analytics.total_jobs === 0 && (
        <div className="rounded-xl border border-[#E2E8F0] bg-white p-8 text-center">
          <div className="mx-auto h-11 w-11 rounded-full bg-[#EEF2FF] text-[#4F46E5] flex items-center justify-center mb-3">
            <FileSearch className="h-5 w-5" />
          </div>
          <h2 className="text-base font-semibold text-[#0F172A]">Set up your first hiring pipeline</h2>
          <p className="text-xs text-slate-500 max-w-md mx-auto mt-1 mb-5">
            Create a job opening to upload PDF/DOCX resumes, or load sample demo resumes to preview Gemini-powered extraction and deterministic scoring.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => navigate('/jobs?create=1')}
              className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white text-xs font-medium"
            >
              <Plus className="h-3.5 w-3.5" />
              Create Job Opening
            </button>
            <button
              type="button"
              disabled={loadingSample}
              onClick={() => void onLoadSample()}
              className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] hover:bg-[#EEF2FF] text-slate-700 hover:text-[#4F46E5] text-xs font-medium disabled:opacity-60"
            >
              <FlaskConical className="h-3.5 w-3.5" />
              {loadingSample ? 'Loading Demo...' : 'Load Sample Resumes'}
            </button>
          </div>
        </div>
      )}

      {analytics && (
        <>
          {/* Primary KPI Row */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-xl border border-[#E2E8F0] bg-white p-4">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Active / Total Jobs</span>
                <Briefcase className="h-4 w-4 text-slate-400" />
              </div>
              <div className="mt-2 text-2xl font-semibold text-[#0F172A] tabular-nums">
                {analytics.active_jobs ?? 0}
                <span className="text-sm font-normal text-slate-400 ml-1">/ {analytics.total_jobs}</span>
              </div>
              <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                {analytics.draft_jobs ?? 0} draft · {analytics.closed_jobs ?? 0} closed
              </div>
            </div>

            <div className="rounded-xl border border-[#E2E8F0] bg-white p-4">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Candidates Screened</span>
                <Users className="h-4 w-4 text-slate-400" />
              </div>
              <div className="mt-2 text-2xl font-semibold text-[#0F172A] tabular-nums">
                {analytics.analyzed_candidates}
                <span className="text-sm font-normal text-slate-400 ml-1">/ {analytics.total_resumes}</span>
              </div>
              <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                {analytics.awaiting_review_count} awaiting review
              </div>
            </div>

            <div className="rounded-xl border border-[#E2E8F0] bg-white p-4">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Shortlisted & Interviews</span>
                <Star className="h-4 w-4 text-emerald-600" />
              </div>
              <div className="mt-2 text-2xl font-semibold text-[#0F172A] tabular-nums">
                {analytics.shortlisted_count}
              </div>
              <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                {analytics.interview_count} scheduled · {analytics.interview_completed_count ?? 0} completed
              </div>
            </div>

            <div className="rounded-xl border border-[#E2E8F0] bg-white p-4">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Average Match Score</span>
                <TrendingUp className="h-4 w-4 text-[#4F46E5]" />
              </div>
              <div className="mt-2 text-2xl font-semibold text-[#0F172A] font-mono tabular-nums">
                {analytics.average_match_score}%
              </div>
              <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                {analytics.strong_fit_count} strong fit · {analytics.potential_count} potential
              </div>
            </div>
          </div>

          {/* Secondary Status Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="rounded-lg border border-[#E2E8F0] bg-white px-4 py-3 flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-slate-600">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" /> Selected
              </span>
              <span className="font-mono font-semibold text-[#0F172A] tabular-nums">{analytics.selected_count}</span>
            </div>
            <div className="rounded-lg border border-[#E2E8F0] bg-white px-4 py-3 flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-slate-600">
                <XCircle className="h-3.5 w-3.5 text-red-600" /> Rejected
              </span>
              <span className="font-mono font-semibold text-[#0F172A] tabular-nums">
                {analytics.rejected_count ?? analytics.declined_count}
              </span>
            </div>
            <div className="rounded-lg border border-[#E2E8F0] bg-white px-4 py-3 flex items-center justify-between">
              <span className="text-slate-600">Shortlist Rate</span>
              <span className="font-mono font-semibold text-[#0F172A] tabular-nums">
                {analytics.conversion_rates?.screened_to_shortlisted ?? 0}%
              </span>
            </div>
            <div className="rounded-lg border border-[#E2E8F0] bg-white px-4 py-3 flex items-center justify-between">
              <span className="text-slate-600">Selection Rate</span>
              <span className="font-mono font-semibold text-[#0F172A] tabular-nums">
                {analytics.conversion_rates?.overall_selection_rate ?? 0}%
              </span>
            </div>
          </div>

          {/* Charts Row */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-xl border border-[#E2E8F0] bg-white p-5">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-sm font-semibold text-[#0F172A]">Pipeline Funnel</h2>
                <Link to="/shortlist" className="text-xs font-medium text-[#4F46E5] hover:underline">
                  Open Pipeline
                </Link>
              </div>
              <div className="h-60">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={analytics.pipeline_distribution}
                    layout="vertical"
                    margin={{ top: 0, right: 16, left: 10, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#F1F5F9" horizontal={false} />
                    <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: '#64748B' }} />
                    <YAxis
                      type="category"
                      dataKey="stage"
                      width={126}
                      tick={{ fontSize: 11, fill: '#334155' }}
                    />
                    <Tooltip
                      contentStyle={{
                        fontSize: 12,
                        borderRadius: 8,
                        border: '1px solid #E2E8F0',
                        boxShadow: '0 4px 12px rgba(15,23,42,0.06)',
                      }}
                    />
                    <Bar dataKey="count" fill="#4F46E5" radius={[0, 4, 4, 0]} maxBarSize={22} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="rounded-xl border border-[#E2E8F0] bg-white p-5">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-sm font-semibold text-[#0F172A]">Score Distribution</h2>
                <Link to="/analytics" className="text-xs font-medium text-[#4F46E5] hover:underline">
                  Full Analytics
                </Link>
              </div>
              <div className="h-60">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={analytics.score_distribution} margin={{ top: 8, right: 16, left: -12, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#F1F5F9" vertical={false} />
                    <XAxis dataKey="bucket" tick={{ fontSize: 11, fill: '#64748B' }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748B' }} />
                    <Tooltip
                      contentStyle={{
                        fontSize: 12,
                        borderRadius: 8,
                        border: '1px solid #E2E8F0',
                      }}
                    />
                    <Bar dataKey="count" radius={[4, 4, 0, 0]} maxBarSize={44}>
                      {analytics.score_distribution.map((entry, idx) => (
                        <Cell key={entry.bucket} fill={scoreColors[idx % scoreColors.length]} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* Pending Actions & Upcoming Interviews */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-xl border border-[#E2E8F0] bg-white p-5">
              <h2 className="text-sm font-semibold text-[#0F172A] mb-3">Pending Recruiter Actions</h2>
              {!analytics.pending_actions || analytics.pending_actions.length === 0 ? (
                <p className="text-xs text-slate-500 py-6 text-center">
                  All caught up. No pending reviews, failures, or draft jobs.
                </p>
              ) : (
                <div className="divide-y divide-[#F1F5F9]">
                  {analytics.pending_actions.map((act) => (
                    <Link
                      key={act.id}
                      to={act.href}
                      className="flex items-center justify-between gap-3 py-3 hover:bg-[#F8FAFC] -mx-2 px-2 rounded-lg transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-[#0F172A]">{act.title}</div>
                        <div className="text-[11px] text-slate-500">{act.subtitle}</div>
                      </div>
                      <ArrowRight className="h-4 w-4 text-slate-400 shrink-0" />
                    </Link>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-xl border border-[#E2E8F0] bg-white p-5">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-sm font-semibold text-[#0F172A]">Upcoming Interviews</h2>
                <Link to="/interviews" className="text-xs font-medium text-[#4F46E5] hover:underline">
                  Manage
                </Link>
              </div>
              {!analytics.upcoming_interviews || analytics.upcoming_interviews.length === 0 ? (
                <div className="py-6 text-center">
                  <Calendar className="h-5 w-5 text-slate-300 mx-auto mb-1.5" />
                  <p className="text-xs text-slate-500">No upcoming interviews scheduled.</p>
                </div>
              ) : (
                <div className="divide-y divide-[#F1F5F9]">
                  {analytics.upcoming_interviews.slice(0, 5).map((iv) => (
                    <div key={iv.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                      <div className="min-w-0">
                        <div className="font-medium text-[#0F172A] truncate">{iv.candidate_name}</div>
                        <div className="text-[11px] text-slate-500 truncate">
                          {iv.job_title} · {iv.stage} · {iv.interview_type}
                        </div>
                      </div>
                      <span className="font-mono text-[11px] text-slate-600 tabular-nums whitespace-nowrap">
                        {new Date(iv.scheduled_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Recent Jobs & Recent Candidates */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-xl border border-[#E2E8F0] bg-white overflow-hidden">
              <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between">
                <h2 className="text-sm font-semibold text-[#0F172A]">Recent Jobs</h2>
                <Link to="/jobs" className="text-xs font-medium text-[#4F46E5] hover:underline">
                  View all
                </Link>
              </div>
              {!analytics.recent_jobs || analytics.recent_jobs.length === 0 ? (
                <p className="p-5 text-xs text-slate-500 text-center">No job openings created yet.</p>
              ) : (
                <div className="divide-y divide-[#F1F5F9]">
                  {analytics.recent_jobs.map((j) => (
                    <Link
                      key={j.id}
                      to={`/screener?jobId=${j.id}`}
                      className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-[#F8FAFC] transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-[#0F172A] truncate">{j.title}</div>
                        <div className="text-[11px] text-slate-500">
                          {j.department || 'General'} · {j.candidate_count} candidate{j.candidate_count === 1 ? '' : 's'}
                        </div>
                      </div>
                      <JobStatusLabel status={j.status} />
                    </Link>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-xl border border-[#E2E8F0] bg-white overflow-hidden">
              <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between">
                <h2 className="text-sm font-semibold text-[#0F172A]">Recent Candidates</h2>
                <Link to="/candidates" className="text-xs font-medium text-[#4F46E5] hover:underline">
                  View all
                </Link>
              </div>
              {!analytics.recent_candidates || analytics.recent_candidates.length === 0 ? (
                <p className="p-5 text-xs text-slate-500 text-center">No candidates uploaded yet.</p>
              ) : (
                <div className="divide-y divide-[#F1F5F9]">
                  {analytics.recent_candidates.map((c) => (
                    <Link
                      key={c.id}
                      to={`/candidates?open=${c.id}`}
                      className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-[#F8FAFC] transition-colors"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-medium text-[#0F172A] truncate">{c.name}</div>
                        <div className="text-[11px] text-slate-500 truncate">
                          {c.job_title} · {formatRelativeDate(c.created_at)}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {c.overall_score != null && (
                          <span className="text-xs font-mono font-semibold text-[#0F172A] tabular-nums">
                            {Math.round(c.overall_score)}%
                          </span>
                        )}
                        {c.recommendation ? (
                          <RecommendationBadge recommendation={c.recommendation} />
                        ) : (
                          <StageBadge stage={c.current_stage} />
                        )}
                      </div>
                    </Link>
                  ))}
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
