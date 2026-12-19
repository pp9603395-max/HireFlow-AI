import { CheckCircle2, ExternalLink, Globe, Loader2, Sparkles } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useToast } from '../components/Toast';
import { apiFetch, safeExternalUrl } from '../lib/api';
import type {
  Job,
  JobPostingRecord,
  PlatformPostStatus,
  PlatformRecommendation,
  RecruitmentPlatform,
} from '../types';

export function PlatformsPage({ refreshToken }: { refreshToken: number }) {
  const { notify } = useToast();
  const [platforms, setPlatforms] = useState<RecruitmentPlatform[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [postings, setPostings] = useState<JobPostingRecord[]>([]);
  const [selectedJobId, setSelectedJobId] = useState('');
  const [recommendations, setRecommendations] = useState<PlatformRecommendation[]>([]);
  const [tracking, setTracking] = useState<Record<string, PlatformPostStatus>>({});
  const [savingPlatformId, setSavingPlatformId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [recommending, setRecommending] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [platData, jobsData, postingsData] = await Promise.all([
        apiFetch<RecruitmentPlatform[]>('/api/platforms'),
        apiFetch<Job[]>('/api/jobs'),
        apiFetch<JobPostingRecord[]>('/api/job-postings').catch(() => [] as JobPostingRecord[]),
      ]);
      setPlatforms(platData || []);
      setJobs(jobsData || []);
      setPostings(postingsData || []);
      if (jobsData?.length) {
        setSelectedJobId((prev) => prev || jobsData[0].id);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load recruitment platforms.', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void load();
  }, [load, refreshToken]);

  const activePosting = postings.find((p) => p.job_id === selectedJobId) || null;

  useEffect(() => {
    const nextTracking: Record<string, PlatformPostStatus> = {};
    if (activePosting?.platform_tracking) {
      for (const [key, entry] of Object.entries(activePosting.platform_tracking)) {
        if (entry?.status) {
          nextTracking[key] = entry.status;
        }
      }
    }
    setTracking(nextTracking);
  }, [activePosting]);

  async function handleMatch() {
    const job = jobs.find((j) => j.id === selectedJobId);
    if (!job) {
      notify('Select a job opening first.', 'error');
      return;
    }
    setRecommending(true);
    try {
      const res = await apiFetch<{ recommendations: PlatformRecommendation[] }>(
        '/api/ai/recommend-platforms',
        {
          method: 'POST',
          body: JSON.stringify({
            title: job.title,
            location: job.location,
            employmentType: job.employment_type,
            experienceRange: `${job.experience_min}${job.experience_max ? `–${job.experience_max}` : '+'} years`,
            requiredSkills: job.required_skills,
            description: job.description,
          }),
        }
      );
      setRecommendations(res.recommendations || []);
      notify('Ranked platforms using verified catalog criteria.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to generate recommendations.', 'error');
    } finally {
      setRecommending(false);
    }
  }

  async function setStatus(platformId: string, status: PlatformPostStatus) {
    const prev = tracking[platformId] || 'recommended';
    setTracking((curr) => ({ ...curr, [platformId]: status }));
    const label =
      status === 'published_manual'
        ? 'Manually Published'
        : status === 'copied_ready'
        ? 'Copied & Ready'
        : 'Recommended';

    if (!activePosting) {
      notify(`Marked ${label} for this session. Save a job posting for this role to persist status.`, 'info');
      return;
    }

    setSavingPlatformId(platformId);
    try {
      const res = await apiFetch<{ jobPosting: JobPostingRecord }>(
        `/api/job-postings/${activePosting.id}/platform-status`,
        {
          method: 'PATCH',
          body: JSON.stringify({ platformId, status }),
        }
      );
      setPostings((curr) =>
        curr.map((item) => (item.id === activePosting.id ? res.jobPosting : item))
      );
      notify(`Saved platform status: ${label}.`, 'success');
    } catch (err) {
      setTracking((curr) => ({ ...curr, [platformId]: prev }));
      notify(err instanceof Error ? err.message : 'Failed to persist platform status.', 'error');
    } finally {
      setSavingPlatformId(null);
    }
  }

  const recById = new Map(recommendations.map((r) => [r.platform_id, r]));
  const ordered = [...platforms].sort((a, b) => {
    const ra = recById.get(a.id)?.suitability_rating ?? -1;
    const rb = recById.get(b.id)?.suitability_rating ?? -1;
    return rb - ra;
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#0F172A]">
            Recruitment Platform Recommendations
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Verified job boards stored in Supabase. No fake pricing or automatic posting claims — publish manually via official links.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedJobId}
            onChange={(e) => setSelectedJobId(e.target.value)}
            className="h-9 px-3 rounded-lg border border-[#E2E8F0] bg-white text-xs text-slate-700"
          >
            <option value="">Select Job Opening...</option>
            {jobs.map((j) => (
              <option key={j.id} value={j.id}>
                {j.title}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={!selectedJobId || recommending}
            onClick={() => void handleMatch()}
            className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white text-xs font-medium disabled:opacity-50"
          >
            {recommending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
            Rank for Role
          </button>
        </div>
      </div>

      {loading ? (
        <div className="p-16 flex items-center justify-center gap-2 text-xs text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin text-[#4F46E5]" />
          Loading verified platform catalog...
        </div>
      ) : ordered.length === 0 ? (
        <div className="rounded-xl border border-[#E2E8F0] bg-white p-12 text-center">
          <Globe className="h-6 w-6 text-slate-300 mx-auto mb-2" />
          <p className="text-sm font-medium text-[#0F172A]">No platforms found in catalog</p>
          <p className="text-xs text-slate-500 mt-1">
            Run migration 0001_initial_schema.sql in Supabase to seed the 7 verified recruitment platforms.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {ordered.map((p) => {
            const rec = recById.get(p.id);
            const postStatus = tracking[p.id] || 'recommended';
            const officialHref = safeExternalUrl(p.official_url);
            const postHref = safeExternalUrl(p.posting_url);

            return (
              <div
                key={p.id}
                className="rounded-xl border border-[#E2E8F0] bg-white p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h2 className="text-sm font-semibold text-[#0F172A]">{p.platform_name}</h2>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        {p.geographic_coverage} · Verified {p.last_verified_at}
                      </p>
                    </div>
                    {rec && (
                      <div className="text-right shrink-0">
                        <div className="font-mono text-base font-semibold text-[#4F46E5] tabular-nums">
                          {rec.suitability_rating}%
                        </div>
                        <div className="text-[11px] text-slate-500">{rec.suitability_tier}</div>
                      </div>
                    )}
                  </div>

                  <p className="text-xs text-slate-600 leading-relaxed">{p.audience}</p>

                  {rec && (
                    <div className="rounded-lg bg-[#EEF2FF]/60 border border-[#E0E7FF] p-3 space-y-1">
                      <div className="text-[11px] font-semibold text-[#3730A3]">Why it fits this role</div>
                      <p className="text-[11px] text-slate-700">{rec.target_audience_fit}</p>
                      <ul className="list-disc pl-4 text-[11px] text-slate-600 space-y-0.5">
                        {rec.match_reasons.map((r, i) => (
                          <li key={i}>{r}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[11px]">
                    <div>
                      <div className="font-medium text-emerald-700 mb-1">Advantages</div>
                      <ul className="list-disc pl-4 text-slate-600 space-y-0.5">
                        {(p.advantages || []).slice(0, 3).map((a, i) => (
                          <li key={i}>{a}</li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <div className="font-medium text-slate-700 mb-1">Limitations</div>
                      <ul className="list-disc pl-4 text-slate-600 space-y-0.5">
                        {(p.limitations || []).slice(0, 3).map((l, i) => (
                          <li key={i}>{l}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </div>

                <div className="pt-3 border-t border-[#F1F5F9] flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2">
                    <select
                      value={postStatus}
                      disabled={savingPlatformId === p.id}
                      onChange={(e) => void setStatus(p.id, e.target.value as PlatformPostStatus)}
                      aria-label={`Posting status for ${p.platform_name}`}
                      className="h-8 px-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] text-[11px] font-medium text-slate-700 disabled:opacity-50"
                    >
                      <option value="recommended">Recommended</option>
                      <option value="copied_ready">Copied & Ready</option>
                      <option value="published_manual">Published Manually</option>
                    </select>
                    {postStatus === 'published_manual' && (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    {officialHref && (
                      <a
                        href={officialHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] text-slate-600 hover:text-[#0F172A]"
                      >
                        Site <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                    {postHref && (
                      <a
                        href={postHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 h-8 px-3 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white text-[11px] font-medium"
                      >
                        Post Manually <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
