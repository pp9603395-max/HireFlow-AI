import {
  Archive,
  Briefcase,
  Copy,
  Edit3,
  FileSearch,
  Loader2,
  PauseCircle,
  PlayCircle,
  Plus,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { JobModal } from '../components/JobModal';
import { JobStatusLabel } from '../components/StageBadge';
import { useToast } from '../components/Toast';
import { useAuth } from '../contexts/AuthContext';
import { apiFetch, formatRelativeDate } from '../lib/api';
import type { Candidate, Job, JobStatus } from '../types';

interface JobsPageProps {
  refreshToken: number;
  onDataChanged: () => void;
}

export function JobsPage({ refreshToken, onDataChanged }: JobsPageProps) {
  const { profile } = useAuth();
  const { notify } = useToast();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [jobs, setJobs] = useState<Job[]>([]);
  const [candidateCounts, setCandidateCounts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | JobStatus>('all');
  const [deptFilter, setDeptFilter] = useState('all');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingJob, setEditingJob] = useState<Job | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Job | null>(null);

  const loadJobs = useCallback(async () => {
    setLoading(true);
    try {
      const [jobsData, candsData] = await Promise.all([
        apiFetch<Job[]>('/api/jobs'),
        apiFetch<Candidate[]>('/api/candidates').catch(() => [] as Candidate[]),
      ]);
      setJobs(jobsData || []);
      const counts: Record<string, number> = {};
      for (const c of candsData || []) {
        counts[c.job_id] = (counts[c.job_id] || 0) + 1;
      }
      setCandidateCounts(counts);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load job openings.', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadJobs();
  }, [loadJobs, refreshToken]);

  useEffect(() => {
    if (searchParams.get('create') === '1') {
      setEditingJob(null);
      setModalOpen(true);
      searchParams.delete('create');
      setSearchParams(searchParams, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const departments = useMemo(() => {
    const set = new Set<string>();
    jobs.forEach((j) => {
      if (j.department?.trim()) set.add(j.department.trim());
    });
    return Array.from(set).sort();
  }, [jobs]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return jobs.filter((j) => {
      if (statusFilter !== 'all' && j.status !== statusFilter) return false;
      if (deptFilter !== 'all' && (j.department || '') !== deptFilter) return false;
      if (!q) return true;
      return (
        j.title.toLowerCase().includes(q) ||
        (j.department || '').toLowerCase().includes(q) ||
        (j.location || '').toLowerCase().includes(q) ||
        (j.required_skills || []).some((s) => s.toLowerCase().includes(q))
      );
    });
  }, [jobs, search, statusFilter, deptFilter]);

  async function handleStatusChange(job: Job, status: JobStatus) {
    setBusyId(job.id);
    try {
      await apiFetch(`/api/jobs/${job.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      notify(`Job marked as ${status}.`, 'success');
      await loadJobs();
      onDataChanged();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update job status.', 'error');
    } finally {
      setBusyId(null);
    }
  }

  async function handleDuplicate(job: Job) {
    setBusyId(job.id);
    try {
      await apiFetch(`/api/jobs/${job.id}/duplicate`, { method: 'POST' });
      notify(`Duplicated "${job.title}" as a draft.`, 'success');
      await loadJobs();
      onDataChanged();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to duplicate job.', 'error');
    } finally {
      setBusyId(null);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setBusyId(deleteTarget.id);
    try {
      await apiFetch(`/api/jobs/${deleteTarget.id}`, { method: 'DELETE' });
      notify(`Deleted "${deleteTarget.title}".`, 'success');
      setDeleteTarget(null);
      await loadJobs();
      onDataChanged();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to delete job.', 'error');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#0F172A]">Job Openings</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Manage roles, scoring weights, publishing status, and candidate screening pools.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setEditingJob(null);
            setModalOpen(true);
          }}
          className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white text-xs font-medium self-start sm:self-auto"
        >
          <Plus className="h-3.5 w-3.5" />
          Create Job Opening
        </button>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search title, department, skill..."
            className="w-full h-9 pl-9 pr-3 rounded-lg border border-[#E2E8F0] bg-white text-xs"
          />
        </div>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'all' | JobStatus)}
          className="h-9 px-3 rounded-lg border border-[#E2E8F0] bg-white text-xs text-slate-700"
        >
          <option value="all">All Statuses</option>
          <option value="open">Open</option>
          <option value="draft">Draft</option>
          <option value="paused">Paused</option>
          <option value="closed">Closed</option>
        </select>

        {departments.length > 0 && (
          <select
            value={deptFilter}
            onChange={(e) => setDeptFilter(e.target.value)}
            className="h-9 px-3 rounded-lg border border-[#E2E8F0] bg-white text-xs text-slate-700"
          >
            <option value="all">All Departments</option>
            {departments.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Jobs Table */}
      <div className="rounded-xl border border-[#E2E8F0] bg-white overflow-hidden">
        {loading ? (
          <div className="p-12 flex items-center justify-center gap-2 text-xs text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin text-[#4F46E5]" />
            Loading job openings...
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-12 text-center">
            <Briefcase className="h-6 w-6 text-slate-300 mx-auto mb-2" />
            <p className="text-sm font-medium text-[#0F172A]">No matching job openings</p>
            <p className="text-xs text-slate-500 mt-1">
              {jobs.length === 0 ? 'Create your first role to start screening resumes.' : 'Try adjusting your search or status filter.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] text-xs border-collapse">
              <thead>
                <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-left text-slate-500">
                  <th className="px-4 py-3 font-medium">Role</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">Location / Type</th>
                  <th className="px-4 py-3 font-medium text-right">Candidates</th>
                  <th className="px-4 py-3 font-medium text-right">Updated</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F9]">
                {filtered.map((job) => {
                  const count = candidateCounts[job.id] || 0;
                  const isBusy = busyId === job.id;
                  return (
                    <tr key={job.id} className="hover:bg-[#F8FAFC] transition-colors">
                      <td className="px-4 py-3">
                        <div className="font-medium text-[#0F172A] flex items-center gap-2">
                          <span>{job.title}</span>
                          {job.is_sample && (
                            <span className="text-[10px] font-semibold text-[#4F46E5]">DEMO</span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {job.department || 'General'} · {job.required_skills.slice(0, 3).join(', ') || 'No skills listed'}
                          {job.required_skills.length > 3 ? ` +${job.required_skills.length - 3}` : ''}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <JobStatusLabel status={job.status} />
                      </td>
                      <td className="px-4 py-3 text-slate-600">
                        {[job.location || 'Unspecified', job.employment_type || 'Full-time'].join(' · ')}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-medium text-[#0F172A] tabular-nums">
                        {count}
                      </td>
                      <td className="px-4 py-3 text-right text-slate-500 tabular-nums whitespace-nowrap">
                        {formatRelativeDate(job.updated_at || job.created_at)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => navigate(`/screener?jobId=${job.id}`)}
                            title="Screen resumes"
                            className="p-1.5 rounded-md text-slate-500 hover:text-[#4F46E5] hover:bg-[#EEF2FF]"
                          >
                            <FileSearch className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => navigate(`/job-post?jobId=${job.id}`)}
                            title="Open in JD Studio"
                            className="p-1.5 rounded-md text-slate-500 hover:text-[#4F46E5] hover:bg-[#EEF2FF]"
                          >
                            <Sparkles className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setEditingJob(job);
                              setModalOpen(true);
                            }}
                            title="Edit job & weights"
                            className="p-1.5 rounded-md text-slate-500 hover:text-[#0F172A] hover:bg-[#F1F5F9]"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleDuplicate(job)}
                            title="Duplicate as draft"
                            className="p-1.5 rounded-md text-slate-500 hover:text-[#0F172A] hover:bg-[#F1F5F9]"
                          >
                            <Copy className="h-3.5 w-3.5" />
                          </button>
                          {job.status === 'open' ? (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleStatusChange(job, 'paused')}
                              title="Pause job"
                              className="p-1.5 rounded-md text-slate-500 hover:text-amber-700 hover:bg-amber-50"
                            >
                              <PauseCircle className="h-3.5 w-3.5" />
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleStatusChange(job, 'open')}
                              title="Open / Reopen job"
                              className="p-1.5 rounded-md text-slate-500 hover:text-emerald-700 hover:bg-emerald-50"
                            >
                              <PlayCircle className="h-3.5 w-3.5" />
                            </button>
                          )}
                          {job.status !== 'closed' && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleStatusChange(job, 'closed')}
                              title="Close job"
                              className="p-1.5 rounded-md text-slate-500 hover:text-slate-800 hover:bg-slate-100"
                            >
                              <Archive className="h-3.5 w-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => setDeleteTarget(job)}
                            title="Delete job"
                            className="p-1.5 rounded-md text-slate-400 hover:text-red-700 hover:bg-red-50"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {modalOpen && (
        <JobModal
          open={modalOpen}
          editingJob={editingJob}
          defaultWeights={profile?.default_scoring_weights}
          defaultThresholds={profile?.default_score_thresholds}
          defaultCompanyName={profile?.company_name}
          onClose={() => {
            setModalOpen(false);
            setEditingJob(null);
          }}
          onSaved={() => {
            void loadJobs();
            onDataChanged();
          }}
        />
      )}

      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="fixed inset-0 bg-slate-900/40" onClick={() => setDeleteTarget(null)} />
          <div className="relative z-10 w-full max-w-md rounded-xl border border-[#E2E8F0] bg-white p-6 shadow-xl space-y-4">
            <h3 className="text-base font-semibold text-[#0F172A]">Delete job opening?</h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              Deleting <strong>{deleteTarget.title}</strong> will permanently remove its candidates, analyses, notes, and associated records.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="h-9 px-4 rounded-lg border border-[#E2E8F0] text-xs font-medium text-slate-700 hover:bg-[#F1F5F9]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyId === deleteTarget.id}
                onClick={() => void confirmDelete()}
                className="h-9 px-4 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-medium disabled:opacity-60"
              >
                {busyId === deleteTarget.id ? 'Deleting...' : 'Delete Permanently'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
