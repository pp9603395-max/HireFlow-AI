import { Calendar, CheckCircle2, Loader2, Plus, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useToast } from '../components/Toast';
import { apiFetch } from '../lib/api';
import type { Candidate, Interview, InterviewRecommendation, InterviewStatus, Job } from '../types';

export function InterviewsPage({ refreshToken, onDataChanged }: { refreshToken: number; onDataChanged: () => void }) {
  const { notify } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const [interviews, setInterviews] = useState<Interview[]>([]);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [loading, setLoading] = useState(true);
  const [migrationNote, setMigrationNote] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | InterviewStatus>('all');

  const [createOpen, setCreateOpen] = useState(false);
  const [candidateId, setCandidateId] = useState('');
  const [scheduledAt, setScheduledAt] = useState('');
  const [duration, setDuration] = useState('45');
  const [interviewType, setInterviewType] = useState('Video');
  const [stage, setStage] = useState('Technical Screening');
  const [interviewer, setInterviewer] = useState('');
  const [location, setLocation] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const [feedbackTarget, setFeedbackTarget] = useState<Interview | null>(null);
  const [feedbackText, setFeedbackText] = useState('');
  const [feedbackRating, setFeedbackRating] = useState('4');
  const [feedbackRec, setFeedbackRec] = useState<InterviewRecommendation>('Hire');

  const loadData = useCallback(async () => {
    setLoading(true);
    setMigrationNote(null);
    try {
      const [candsData, jobsData] = await Promise.all([
        apiFetch<Candidate[]>('/api/candidates'),
        apiFetch<Job[]>('/api/jobs'),
      ]);
      setCandidates(candsData || []);
      setJobs(jobsData || []);
      try {
        const res = await apiFetch<{ interviews: Interview[] }>('/api/interviews');
        setInterviews(res.interviews || []);
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (/schema cache|does not exist|interviews/i.test(msg)) {
          setMigrationNote('Run Supabase migration 0003_enterprise_upgrade.sql to enable persistent interview scheduling.');
        } else {
          notify(msg || 'Failed to load interviews.', 'error');
        }
        setInterviews([]);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load data.', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadData();
  }, [loadData, refreshToken]);

  useEffect(() => {
    const sched = searchParams.get('schedule');
    if (sched) {
      setCandidateId(sched);
      setCreateOpen(true);
      searchParams.delete('schedule');
      setSearchParams(searchParams, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    const cand = candidates.find((c) => c.id === candidateId);
    if (!cand || !scheduledAt) {
      notify('Select a candidate and date/time.', 'error');
      return;
    }
    setSaving(true);
    try {
      await apiFetch('/api/interviews', {
        method: 'POST',
        body: JSON.stringify({
          candidate_id: cand.id,
          job_id: cand.job_id,
          scheduled_at: new Date(scheduledAt).toISOString(),
          duration_minutes: Number(duration) || 45,
          interview_type: interviewType,
          stage: stage.trim() || 'Technical Screening',
          interviewer_name: interviewer.trim() || null,
          meeting_location: location.trim() || null,
          notes: notes.trim() || null,
        }),
      });
      notify('Interview scheduled and candidate moved to Interview Scheduled.', 'success');
      setCreateOpen(false);
      setScheduledAt('');
      setInterviewer('');
      setLocation('');
      setNotes('');
      await loadData();
      onDataChanged();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to schedule interview.', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function saveFeedback(e: FormEvent) {
    e.preventDefault();
    if (!feedbackTarget) return;
    setSaving(true);
    try {
      await apiFetch(`/api/interviews/${feedbackTarget.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          status: 'completed',
          feedback: feedbackText.trim() || null,
          evaluation_rating: Number(feedbackRating) || 4,
          recommendation: feedbackRec,
        }),
      });
      notify('Interview feedback saved and stage updated to Interview Completed.', 'success');
      setFeedbackTarget(null);
      await loadData();
      onDataChanged();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save feedback.', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function updateStatus(id: string, status: InterviewStatus) {
    try {
      await apiFetch(`/api/interviews/${id}`, {
        method: 'PUT',
        body: JSON.stringify({ status }),
      });
      notify(`Interview marked ${status}.`, 'success');
      await loadData();
      onDataChanged();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update interview.', 'error');
    }
  }

  async function removeInterview(id: string) {
    try {
      await apiFetch(`/api/interviews/${id}`, { method: 'DELETE' });
      notify('Interview removed.', 'success');
      await loadData();
      onDataChanged();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to delete interview.', 'error');
    }
  }

  const visible = interviews.filter((i) => statusFilter === 'all' || i.status === statusFilter);
  const jobTitleMap = new Map(jobs.map((j) => [j.id, j.title]));

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#0F172A]">Interviews</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Schedule interviews, track rounds, and record structured hiring feedback.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setCreateOpen(true)}
          disabled={candidates.length === 0 || Boolean(migrationNote)}
          className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white text-xs font-medium disabled:opacity-50 self-start sm:self-auto"
        >
          <Plus className="h-3.5 w-3.5" />
          Schedule Interview
        </button>
      </div>

      {migrationNote && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
          {migrationNote}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {(['all', 'scheduled', 'completed', 'cancelled', 'no_show'] as const).map((st) => (
          <button
            key={st}
            type="button"
            onClick={() => setStatusFilter(st)}
            className={`h-8 px-3 rounded-lg border text-xs font-medium capitalize ${
              statusFilter === st
                ? 'border-[#4F46E5] bg-[#EEF2FF] text-[#4F46E5]'
                : 'border-[#E2E8F0] bg-white text-slate-600 hover:bg-[#F8FAFC]'
            }`}
          >
            {st.replace('_', ' ')}
          </button>
        ))}
      </div>

      <div className="rounded-xl border border-[#E2E8F0] bg-white overflow-hidden">
        {loading ? (
          <div className="p-12 flex items-center justify-center gap-2 text-xs text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin text-[#4F46E5]" />
            Loading interviews...
          </div>
        ) : visible.length === 0 ? (
          <div className="p-12 text-center">
            <Calendar className="h-6 w-6 text-slate-300 mx-auto mb-2" />
            <p className="text-sm font-medium text-[#0F172A]">No interviews found</p>
            <p className="text-xs text-slate-500 mt-1">
              Schedule an interview with any candidate from your pipeline.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-xs border-collapse">
              <thead>
                <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-left text-slate-500">
                  <th className="px-4 py-3 font-medium">Candidate & Role</th>
                  <th className="px-4 py-3 font-medium">Date & Time</th>
                  <th className="px-4 py-3 font-medium">Round / Format</th>
                  <th className="px-4 py-3 font-medium">Interviewer</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F9]">
                {visible.map((iv) => (
                  <tr key={iv.id} className="hover:bg-[#F8FAFC]">
                    <td className="px-4 py-3">
                      <div className="font-medium text-[#0F172A]">{iv.candidate_name || 'Candidate'}</div>
                      <div className="text-[11px] text-slate-500">{iv.job_title || 'Job Opening'}</div>
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px] text-slate-700 tabular-nums whitespace-nowrap">
                      {new Date(iv.scheduled_at).toLocaleString(undefined, {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}{' '}
                      · {iv.duration_minutes}m
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      {iv.stage} · {iv.interview_type}
                    </td>
                    <td className="px-4 py-3 text-slate-600">{iv.interviewer_name || '—'}</td>
                    <td className="px-4 py-3">
                      <span className="capitalize font-medium text-slate-700">
                        {iv.status.replace('_', ' ')}
                      </span>
                      {iv.recommendation && (
                        <span className="ml-2 text-[11px] text-emerald-700 font-medium">
                          {iv.recommendation}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setFeedbackTarget(iv);
                            setFeedbackText(iv.feedback || '');
                            setFeedbackRating(String(iv.evaluation_rating || 4));
                            setFeedbackRec(iv.recommendation || 'Hire');
                          }}
                          className="inline-flex items-center gap-1 h-7 px-2.5 rounded border border-[#E2E8F0] bg-white hover:bg-[#EEF2FF] text-[11px] font-medium text-slate-700 hover:text-[#4F46E5]"
                        >
                          <CheckCircle2 className="h-3 w-3" />
                          {iv.status === 'completed' ? 'Edit Feedback' : 'Complete'}
                        </button>
                        {iv.status === 'scheduled' && (
                          <button
                            type="button"
                            onClick={() => void updateStatus(iv.id, 'cancelled')}
                            className="h-7 px-2 rounded text-[11px] text-slate-500 hover:text-amber-700 hover:bg-amber-50"
                          >
                            Cancel
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void removeInterview(iv.id)}
                          className="p-1.5 rounded text-slate-400 hover:text-red-700 hover:bg-red-50"
                          aria-label="Delete interview"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Schedule Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="fixed inset-0 bg-slate-900/40" onClick={() => setCreateOpen(false)} />
          <form onSubmit={handleCreate} className="relative z-10 w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-xl border border-[#E2E8F0] bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-[#0F172A]">Schedule Interview</h2>
              <button type="button" onClick={() => setCreateOpen(false)} className="p-1 rounded text-slate-400 hover:text-slate-700">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Candidate *</label>
              <select
                required
                value={candidateId}
                onChange={(e) => setCandidateId(e.target.value)}
                className="w-full h-9 px-3 rounded-lg border border-[#E2E8F0] bg-white text-xs"
              >
                <option value="">Select candidate...</option>
                {candidates.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} — {jobTitleMap.get(c.job_id) || 'Job'}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Date & Time *</label>
                <input
                  type="datetime-local"
                  required
                  value={scheduledAt}
                  onChange={(e) => setScheduledAt(e.target.value)}
                  className="w-full h-9 px-3 rounded-lg border border-[#E2E8F0] text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Duration (minutes)</label>
                <input
                  type="number"
                  min={15}
                  max={240}
                  value={duration}
                  onChange={(e) => setDuration(e.target.value)}
                  className="w-full h-9 px-3 rounded-lg border border-[#E2E8F0] text-xs font-mono"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Format</label>
                <select
                  value={interviewType}
                  onChange={(e) => setInterviewType(e.target.value)}
                  className="w-full h-9 px-3 rounded-lg border border-[#E2E8F0] bg-white text-xs"
                >
                  <option>Video</option>
                  <option>Phone</option>
                  <option>In-Person</option>
                  <option>Technical Panel</option>
                  <option>HR Screening</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Stage / Round</label>
                <input
                  type="text"
                  value={stage}
                  onChange={(e) => setStage(e.target.value)}
                  className="w-full h-9 px-3 rounded-lg border border-[#E2E8F0] text-xs"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Interviewer</label>
                <input
                  type="text"
                  value={interviewer}
                  onChange={(e) => setInterviewer(e.target.value)}
                  placeholder="Name or panel"
                  className="w-full h-9 px-3 rounded-lg border border-[#E2E8F0] text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Meeting Link / Location</label>
                <input
                  type="text"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="Meet link or office room"
                  className="w-full h-9 px-3 rounded-lg border border-[#E2E8F0] text-xs"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Notes</label>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full p-2.5 rounded-lg border border-[#E2E8F0] text-xs"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setCreateOpen(false)} className="h-9 px-4 rounded-lg border border-[#E2E8F0] text-xs font-medium text-slate-700">
                Cancel
              </button>
              <button type="submit" disabled={saving} className="h-9 px-4 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white text-xs font-medium disabled:opacity-60">
                {saving ? 'Scheduling...' : 'Save Interview'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Feedback Modal */}
      {feedbackTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="fixed inset-0 bg-slate-900/40" onClick={() => setFeedbackTarget(null)} />
          <form onSubmit={saveFeedback} className="relative z-10 w-full max-w-md max-h-[90vh] overflow-y-auto rounded-xl border border-[#E2E8F0] bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-[#0F172A] truncate">
                Feedback: {feedbackTarget.candidate_name}
              </h2>
              <button
                type="button"
                onClick={() => setFeedbackTarget(null)}
                aria-label="Close feedback modal"
                className="p-1 rounded text-slate-400 hover:text-slate-700 shrink-0"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Rating (1–5)</label>
                <select
                  value={feedbackRating}
                  onChange={(e) => setFeedbackRating(e.target.value)}
                  className="w-full h-9 px-3 rounded-lg border border-[#E2E8F0] bg-white text-xs"
                >
                  {[5, 4, 3, 2, 1].map((n) => (
                    <option key={n} value={n}>{n} / 5</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Recommendation</label>
                <select
                  value={feedbackRec}
                  onChange={(e) => setFeedbackRec(e.target.value as InterviewRecommendation)}
                  className="w-full h-9 px-3 rounded-lg border border-[#E2E8F0] bg-white text-xs"
                >
                  <option>Strong Hire</option>
                  <option>Hire</option>
                  <option>Hold</option>
                  <option>No Hire</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Structured Notes & Evaluation</label>
              <textarea
                rows={4}
                value={feedbackText}
                onChange={(e) => setFeedbackText(e.target.value)}
                placeholder="Summarize technical depth, communication, strengths, and concerns..."
                className="w-full p-2.5 rounded-lg border border-[#E2E8F0] text-xs"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setFeedbackTarget(null)} className="h-9 px-4 rounded-lg border border-[#E2E8F0] text-xs font-medium text-slate-700">
                Cancel
              </button>
              <button type="submit" disabled={saving} className="h-9 px-4 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white text-xs font-medium disabled:opacity-60">
                {saving ? 'Saving...' : 'Save & Mark Completed'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
