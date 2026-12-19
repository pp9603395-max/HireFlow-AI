import { Download, Loader2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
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
import { useToast } from '../components/Toast';
import { apiFetch, exportToCsv } from '../lib/api';
import type { DashboardAnalytics, Job } from '../types';

export function AnalyticsPage({ refreshToken }: { refreshToken: number }) {
  const { notify } = useToast();
  const [jobs, setJobs] = useState<Job[]>([]);
  const [jobId, setJobId] = useState('');
  const [range, setRange] = useState<'7d' | '30d' | '90d' | 'all'>('all');
  const [data, setData] = useState<DashboardAnalytics | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ range });
      if (jobId) qs.set('jobId', jobId);
      const [jobsRes, analyticsRes] = await Promise.all([
        apiFetch<Job[]>('/api/jobs'),
        apiFetch<DashboardAnalytics>(`/api/dashboard/analytics?${qs.toString()}`),
      ]);
      setJobs(jobsRes || []);
      setData(analyticsRes);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load analytics.', 'error');
    } finally {
      setLoading(false);
    }
  }, [jobId, range, notify]);

  useEffect(() => {
    void load();
  }, [load, refreshToken]);

  function handleExport() {
    if (!data?.job_distribution?.length) return;
    exportToCsv(
      `hireflow-analytics-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Job Title', 'Status', 'Total Candidates', 'Shortlisted+', 'Selected'],
      data.job_distribution.map((j) => [j.job_title, j.status, j.total, j.shortlisted, j.selected])
    );
    notify('Analytics summary exported as CSV.', 'success');
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#0F172A]">Analytics</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Conversion funnels, role-level distribution, and score benchmarks computed from live workspace records.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={jobId}
            onChange={(e) => setJobId(e.target.value)}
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
            className="h-9 px-3 rounded-lg border border-[#E2E8F0] bg-white text-xs text-slate-700"
          >
            <option value="all">All Time</option>
            <option value="7d">Last 7 Days</option>
            <option value="30d">Last 30 Days</option>
            <option value="90d">Last 90 Days</option>
          </select>
          <button
            type="button"
            onClick={handleExport}
            disabled={!data?.job_distribution?.length}
            className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] text-xs font-medium text-slate-700 disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </button>
        </div>
      </div>

      {loading || !data ? (
        <div className="p-16 flex items-center justify-center gap-2 text-xs text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin text-[#4F46E5]" />
          Loading analytics...
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-xl border border-[#E2E8F0] bg-white p-4">
              <div className="text-xs text-slate-500">Screened → Shortlisted</div>
              <div className="mt-1 text-2xl font-mono font-semibold text-[#0F172A] tabular-nums">
                {data.conversion_rates?.screened_to_shortlisted ?? 0}%
              </div>
            </div>
            <div className="rounded-xl border border-[#E2E8F0] bg-white p-4">
              <div className="text-xs text-slate-500">Shortlisted → Interview</div>
              <div className="mt-1 text-2xl font-mono font-semibold text-[#0F172A] tabular-nums">
                {data.conversion_rates?.shortlisted_to_interview ?? 0}%
              </div>
            </div>
            <div className="rounded-xl border border-[#E2E8F0] bg-white p-4">
              <div className="text-xs text-slate-500">Interview → Selected</div>
              <div className="mt-1 text-2xl font-mono font-semibold text-[#0F172A] tabular-nums">
                {data.conversion_rates?.interview_to_selected ?? 0}%
              </div>
            </div>
            <div className="rounded-xl border border-[#E2E8F0] bg-white p-4">
              <div className="text-xs text-slate-500">Overall Selection Rate</div>
              <div className="mt-1 text-2xl font-mono font-semibold text-[#0F172A] tabular-nums">
                {data.conversion_rates?.overall_selection_rate ?? 0}%
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-xl border border-[#E2E8F0] bg-white p-5">
              <h2 className="text-sm font-semibold text-[#0F172A] mb-4">Candidates by Job Opening</h2>
              {(!data.job_distribution || data.job_distribution.length === 0) ? (
                <p className="text-xs text-slate-500 py-12 text-center">No job data available yet.</p>
              ) : (
                <div className="h-72">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.job_distribution} margin={{ top: 8, right: 16, left: -12, bottom: 20 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#F1F5F9" vertical={false} />
                      <XAxis dataKey="job_title" tick={{ fontSize: 10, fill: '#64748B' }} interval={0} angle={-18} textAnchor="end" height={50} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748B' }} />
                      <Tooltip contentStyle={{ fontSize: 12, borderRadius: 8, border: '1px solid #E2E8F0' }} />
                      <Legend wrapperStyle={{ fontSize: 12 }} />
                      <Bar dataKey="total" name="Total" fill="#94A3B8" radius={[4, 4, 0, 0]} maxBarSize={28} />
                      <Bar dataKey="shortlisted" name="Shortlisted+" fill="#4F46E5" radius={[4, 4, 0, 0]} maxBarSize={28} />
                      <Bar dataKey="selected" name="Selected" fill="#10B981" radius={[4, 4, 0, 0]} maxBarSize={28} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            <div className="rounded-xl border border-[#E2E8F0] bg-white p-5">
              <h2 className="text-sm font-semibold text-[#0F172A] mb-4">Stage Breakdown</h2>
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={data.pipeline_distribution}
                    layout="vertical"
                    margin={{ top: 4, right: 16, left: 10, bottom: 4 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#F1F5F9" horizontal={false} />
                    <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: '#64748B' }} />
                    <YAxis type="category" dataKey="stage" width={130} tick={{ fontSize: 11, fill: '#334155' }} />
                    <Tooltip contentStyle={{ fontSize: 12, borderRadius: 8, border: '1px solid #E2E8F0' }} />
                    <Bar dataKey="count" name="Candidates" fill="#4F46E5" radius={[0, 4, 4, 0]} maxBarSize={22} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
