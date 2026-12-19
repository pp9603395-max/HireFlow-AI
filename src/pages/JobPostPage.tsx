import { jsPDF } from 'jspdf';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Globe,
  Loader2,
  Pencil,
  RefreshCw,
  Save,
  Sparkles,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useToast } from '../components/Toast';
import { apiFetch, formatRelativeDate, safeExternalUrl } from '../lib/api';
import type {
  GeneratedJobPostingContent,
  Job,
  JobPostingRecord,
  PlatformRecommendation,
  RecruitmentPlatform,
} from '../types';

interface JobPostPageProps {
  jobs: Job[];
  refreshToken?: number;
  onJobSaved: (job: Job) => Promise<void>;
}

function isFullGeneratedPosting(
  content: unknown
): content is GeneratedJobPostingContent {
  if (!content || typeof content !== 'object') return false;
  const c = content as Record<string, unknown>;
  return (
    typeof c.professional_title === 'string' &&
    typeof c.job_overview === 'string' &&
    Array.isArray(c.responsibilities)
  );
}

export function JobPostPage({ jobs, refreshToken = 0, onJobSaved }: JobPostPageProps) {
  const { notify } = useToast();

  // Linked job & saved posting selectors
  const [activeJobId, setActiveJobId] = useState('');
  const [savedPostings, setSavedPostings] = useState<JobPostingRecord[]>([]);
  const [activePostingId, setActivePostingId] = useState('');
  const [persistedRecJobTitle, setPersistedRecJobTitle] = useState<string | null>(null);

  // Left pane rough JD inputs (roughJd and additionalNotes kept separate)
  const [title, setTitle] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [department, setDepartment] = useState('');
  const [location, setLocation] = useState('');
  const [employmentType, setEmploymentType] = useState('Full-time');
  const [experienceRange, setExperienceRange] = useState('');
  const [requiredSkills, setRequiredSkills] = useState('');
  const [preferredSkills, setPreferredSkills] = useState('');
  const [responsibilities, setResponsibilities] = useState('');
  const [qualifications, setQualifications] = useState('');
  const [salary, setSalary] = useState('');
  const [benefits, setBenefits] = useState('');
  const [roughJd, setRoughJd] = useState('');
  const [additionalNotes, setAdditionalNotes] = useState('');

  // Right pane generated job posting
  const [generated, setGenerated] = useState<GeneratedJobPostingContent | null>(null);
  const [editMode, setEditMode] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [savingJob, setSavingJob] = useState(false);
  const [updatingPosting, setUpdatingPosting] = useState(false);
  const [copied, setCopied] = useState(false);

  // Module 5: Recruitment platform recommendations
  const [catalog, setCatalog] = useState<RecruitmentPlatform[]>([]);
  const [recommendations, setRecommendations] = useState<PlatformRecommendation[]>([]);
  const [loadingPlatforms, setLoadingPlatforms] = useState(false);
  const [comparePlatformMode, setComparePlatformMode] = useState(false);

  const loadSavedPostings = useCallback(async () => {
    try {
      const rows = await apiFetch<JobPostingRecord[]>('/api/job-postings');
      setSavedPostings(rows);
    } catch {
      // Non-fatal
    }
  }, []);

  useEffect(() => {
    apiFetch<RecruitmentPlatform[]>('/api/platforms')
      .then((rows) => setCatalog(rows))
      .catch(() => undefined);
    void loadSavedPostings();
  }, [loadSavedPostings, refreshToken]);

  function handleSelectSavedPosting(postingId: string) {
    setActivePostingId(postingId);
    if (!postingId) {
      setPersistedRecJobTitle(null);
      return;
    }
    const found = savedPostings.find((p) => p.id === postingId);
    if (!found) return;

    setActiveJobId(found.job_id || '');
    const linkedJob = jobs.find((j) => j.id === found.job_id);
    setPersistedRecJobTitle(linkedJob?.title || null);

    if (found.metadata) {
      if (found.metadata.companyName !== undefined) setCompanyName(found.metadata.companyName);
      if (found.metadata.department !== undefined) setDepartment(found.metadata.department);
      if (found.metadata.location !== undefined) setLocation(found.metadata.location);
      if (found.metadata.employmentType !== undefined) {
        setEmploymentType(found.metadata.employmentType);
      }
      if (found.metadata.experienceRange !== undefined) {
        setExperienceRange(found.metadata.experienceRange);
      }
      if (found.metadata.salary !== undefined) setSalary(found.metadata.salary);
      if (found.metadata.benefits !== undefined) setBenefits(found.metadata.benefits);
    }

    if (isFullGeneratedPosting(found.generated_content)) {
      setGenerated(found.generated_content);
      setTitle(found.generated_content.professional_title);
      setEditMode(false);
    } else if (linkedJob) {
      setTitle(linkedJob.title);
      setGenerated(null);
    }

    if (Array.isArray(found.platform_recommendations)) {
      setRecommendations(found.platform_recommendations);
    }
  }

  function handleSelectLinkedJob(jobId: string) {
    setActiveJobId(jobId);
    const job = jobs.find((j) => j.id === jobId);
    if (!job) {
      setPersistedRecJobTitle(null);
      return;
    }
    // Prefill left pane inputs from the chosen job if the recruiter clicks it
    setTitle(job.title);
    setCompanyName(job.company_name || '');
    setDepartment(job.department || '');
    setLocation(job.location || '');
    setEmploymentType(job.employment_type || 'Full-time');
    setExperienceRange(
      job.experience_max ? `${job.experience_min}–${job.experience_max} years` : `${job.experience_min}+ years`
    );
    setRequiredSkills((job.required_skills || []).join(', '));
    setPreferredSkills((job.preferred_skills || []).join(', '));
    setResponsibilities((job.responsibilities || []).join('\n'));
    setQualifications((job.qualifications || []).join('\n'));
    setSalary(job.salary_info || '');
    setBenefits(job.benefits || '');
    setRoughJd(job.description || '');
    setPersistedRecJobTitle(job.title);

    const matchingPosting = savedPostings.find((p) => p.job_id === jobId);
    if (matchingPosting) {
      setActivePostingId(matchingPosting.id);
      if (isFullGeneratedPosting(matchingPosting.generated_content)) {
        setGenerated(matchingPosting.generated_content);
      }
      if (Array.isArray(matchingPosting.platform_recommendations)) {
        setRecommendations(matchingPosting.platform_recommendations);
      }
    } else {
      setActivePostingId('');
    }
  }

  async function handleGenerate() {
    if (!title.trim()) {
      notify('Enter a job title before generating the job posting.', 'error');
      return;
    }
    setGenerating(true);
    try {
      const res = await apiFetch<{ generated_content: GeneratedJobPostingContent }>(
        '/api/ai/generate-jd',
        {
          method: 'POST',
          body: JSON.stringify({
            title,
            companyName,
            department,
            location,
            employmentType,
            experienceRange,
            requiredSkills,
            preferredSkills,
            responsibilities,
            qualifications,
            salary,
            benefits,
            additionalNotes,
            roughJd,
          }),
        }
      );
      setGenerated(res.generated_content);
      setEditMode(false);
      notify('Job posting generated from your supplied facts.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to generate job posting.', 'error');
    } finally {
      setGenerating(false);
    }
  }

  async function handleRecommendPlatforms() {
    const jobTitle = generated?.professional_title || title.trim();
    if (!jobTitle) {
      notify('Provide a job title first to recommend recruitment platforms.', 'error');
      return;
    }
    setLoadingPlatforms(true);
    try {
      const skillList = generated?.required_skills?.length
        ? generated.required_skills
        : requiredSkills
            .split(/[,\n]/)
            .map((s) => s.trim())
            .filter(Boolean);

      const res = await apiFetch<{
        recommendations: PlatformRecommendation[];
        jobId?: string | null;
      }>('/api/ai/recommend-platforms', {
        method: 'POST',
        body: JSON.stringify({
          jobId: activeJobId || undefined,
          title: jobTitle,
          location: location || null,
          employmentType,
          experienceRange: experienceRange || generated?.experience_requirements || null,
          requiredSkills: skillList,
          description: generated?.job_overview || roughJd || undefined,
          industry: department || undefined,
        }),
      });
      setRecommendations(res.recommendations);
      if (res.jobId) {
        const linked = jobs.find((j) => j.id === res.jobId);
        setPersistedRecJobTitle(linked?.title || jobTitle);
        await loadSavedPostings();
        notify(
          `Matched ${res.recommendations.length} platforms and saved to "${linked?.title || jobTitle}".`,
          'success'
        );
      } else {
        setPersistedRecJobTitle(null);
        notify(`Matched ${res.recommendations.length} recruitment platforms.`, 'success');
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Platform matching failed.', 'error');
    } finally {
      setLoadingPlatforms(false);
    }
  }

  function formatPostingAsText(post: GeneratedJobPostingContent): string {
    const sections = [
      post.professional_title,
      '',
      'Job Overview',
      post.job_overview,
      '',
      'Role Description',
      post.role_description,
      '',
      'Responsibilities',
      ...post.responsibilities.map((r) => `- ${r}`),
      '',
      'Required Skills',
      ...post.required_skills.map((s) => `- ${s}`),
      '',
      'Preferred Skills',
      ...post.preferred_skills.map((s) => `- ${s}`),
      '',
      'Experience Requirements',
      post.experience_requirements,
      '',
      'Educational Requirements',
      ...post.educational_requirements.map((e) => `- ${e}`),
    ];

    if (post.salary_note) {
      sections.push('', 'Compensation', post.salary_note);
    }
    if (post.benefits.length > 0) {
      sections.push('', 'Benefits', ...post.benefits.map((b) => `- ${b}`));
    }
    sections.push('', 'How to Apply', post.application_instructions);
    return sections.join('\n');
  }

  async function handleCopy() {
    if (!generated) return;
    try {
      await navigator.clipboard.writeText(formatPostingAsText(generated));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
      notify('Job posting copied to clipboard.', 'success');
    } catch {
      notify('Unable to copy text.', 'error');
    }
  }

  function handleDownloadPdf() {
    if (!generated) return;
    const doc = new jsPDF({ unit: 'pt', format: 'a4' });
    const text = formatPostingAsText(generated);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10.5);
    const wrapped = doc.splitTextToSize(text, 500) as string[];
    let y = 52;
    for (const line of wrapped) {
      if (y > 785) {
        doc.addPage();
        y = 52;
      }
      doc.text(line, 48, y);
      y += 15;
    }
    const safeFile = generated.professional_title.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    doc.save(`${safeFile || 'job-posting'}.pdf`);
  }

  async function handleUpdateSavedPosting() {
    if (!generated || !activePostingId) return;
    setUpdatingPosting(true);
    try {
      await apiFetch(`/api/job-postings/${activePostingId}`, {
        method: 'PUT',
        body: JSON.stringify({
          posting_title: generated.professional_title,
          metadata: {
            companyName,
            department,
            location,
            employmentType,
            experienceRange,
            salary,
            benefits,
          },
          generated_content: generated,
          platform_recommendations: recommendations,
        }),
      });
      await loadSavedPostings();
      notify('Updated saved job posting.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update saved posting.', 'error');
    } finally {
      setUpdatingPosting(false);
    }
  }

  async function handleSaveAsJobOpening() {
    if (!generated) return;
    setSavingJob(true);
    try {
      const expMatch = (experienceRange || generated.experience_requirements).match(/(\d+)/);
      const expMaxMatch = (experienceRange || generated.experience_requirements).match(
        /\d+\s*[–-]\s*(\d+)/
      );

      const createdJob = await apiFetch<Job>('/api/jobs', {
        method: 'POST',
        body: JSON.stringify({
          title: generated.professional_title,
          company_name: companyName.trim() || null,
          department: department.trim() || null,
          location: location.trim() || null,
          employment_type: employmentType,
          experience_min: expMatch ? parseInt(expMatch[1], 10) : 0,
          experience_max: expMaxMatch ? parseInt(expMaxMatch[1], 10) : null,
          description: `${generated.job_overview}\n\n${generated.role_description}`,
          responsibilities: generated.responsibilities,
          required_skills: generated.required_skills,
          preferred_skills: generated.preferred_skills,
          qualifications: generated.educational_requirements,
          salary_info: generated.salary_note,
          benefits: generated.benefits.length > 0 ? generated.benefits.join('\n') : null,
          status: 'open',
        }),
      });

      const createdPosting = await apiFetch<JobPostingRecord>('/api/job-postings', {
        method: 'POST',
        body: JSON.stringify({
          job_id: createdJob.id,
          posting_title: generated.professional_title,
          metadata: {
            companyName,
            department,
            location,
            employmentType,
            experienceRange,
            salary,
            benefits,
          },
          generated_content: generated,
          platform_recommendations: recommendations,
        }),
      });

      setActiveJobId(createdJob.id);
      setActivePostingId(createdPosting.id);
      setPersistedRecJobTitle(createdJob.title);
      await Promise.all([onJobSaved(createdJob), loadSavedPostings()]);
      notify(`Saved "${createdJob.title}" as an active job opening.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save job opening.', 'error');
    } finally {
      setSavingJob(false);
    }
  }

  return (
    <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-8">
      <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#0F172A]">JD → Job Post</h1>
          <p className="mt-1 text-sm text-slate-600">
            Turn rough hiring notes into a structured, inclusive job posting and match it with verified recruitment platforms.
          </p>
        </div>

        {/* Link to existing Job & Load Saved Postings */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">
              Link to Job Opening
            </label>
            <select
              value={activeJobId}
              onChange={(e) => handleSelectLinkedJob(e.target.value)}
              className="h-9 min-w-[200px] px-2.5 rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] text-xs font-medium text-[#0F172A]"
            >
              <option value="">None (New draft)</option>
              {jobs.map((j) => (
                <option key={j.id} value={j.id}>
                  {j.title} {j.is_sample ? '[DEMO]' : ''}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">
              Saved Job Postings ({savedPostings.length})
            </label>
            <select
              value={activePostingId}
              onChange={(e) => handleSelectSavedPosting(e.target.value)}
              className="h-9 min-w-[200px] px-2.5 rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] text-xs font-medium text-[#0F172A]"
            >
              <option value="">Select saved posting...</option>
              {savedPostings.map((p) => {
                const labelTitle =
                  p.posting_title ||
                  (p.generated_content as { professional_title?: string })?.professional_title ||
                  'Untitled Posting';
                return (
                  <option key={p.id} value={p.id}>
                    {labelTitle} · {formatRelativeDate(p.updated_at || p.created_at)}
                  </option>
                );
              })}
            </select>
          </div>
        </div>
      </div>

      {/* 50/50 Split Pane */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        {/* LEFT PANE: Rough JD Input */}
        <section className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#0F172A]">Rough JD Input</h2>
            <span className="text-xs text-slate-500">Only supplied facts are used</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Job title *</label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Product Engineer"
                className="w-full h-9 px-3 rounded-lg border border-[#E2E8F0] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Company name</label>
              <input
                type="text"
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                placeholder="Optional"
                className="w-full h-9 px-3 rounded-lg border border-[#E2E8F0] text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Department</label>
              <input
                type="text"
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                placeholder="Engineering"
                className="w-full h-9 px-3 rounded-lg border border-[#E2E8F0] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Location</label>
              <input
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="Bengaluru / Remote"
                className="w-full h-9 px-3 rounded-lg border border-[#E2E8F0] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Employment type
              </label>
              <select
                value={employmentType}
                onChange={(e) => setEmploymentType(e.target.value)}
                className="w-full h-9 px-2.5 rounded-lg border border-[#E2E8F0] text-sm bg-[#FFFFFF]"
              >
                <option>Full-time</option>
                <option>Part-time</option>
                <option>Contract</option>
                <option>Internship</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Experience range
              </label>
              <input
                type="text"
                value={experienceRange}
                onChange={(e) => setExperienceRange(e.target.value)}
                placeholder="2–5 years"
                className="w-full h-9 px-3 rounded-lg border border-[#E2E8F0] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Salary (only if supplied)
              </label>
              <input
                type="text"
                value={salary}
                onChange={(e) => setSalary(e.target.value)}
                placeholder="Leave blank if undisclosed"
                className="w-full h-9 px-3 rounded-lg border border-[#E2E8F0] text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Required skills</label>
            <input
              type="text"
              value={requiredSkills}
              onChange={(e) => setRequiredSkills(e.target.value)}
              placeholder="TypeScript, React, Node.js, PostgreSQL"
              className="w-full h-9 px-3 rounded-lg border border-[#E2E8F0] text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Preferred skills
            </label>
            <input
              type="text"
              value={preferredSkills}
              onChange={(e) => setPreferredSkills(e.target.value)}
              placeholder="Docker, AWS, Redis"
              className="w-full h-9 px-3 rounded-lg border border-[#E2E8F0] text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Key responsibilities
            </label>
            <textarea
              rows={3}
              value={responsibilities}
              onChange={(e) => setResponsibilities(e.target.value)}
              placeholder="Bullet points or short summary..."
              className="w-full p-3 rounded-lg border border-[#E2E8F0] text-sm"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Qualifications</label>
              <input
                type="text"
                value={qualifications}
                onChange={(e) => setQualifications(e.target.value)}
                placeholder="Degree or equivalent experience"
                className="w-full h-9 px-3 rounded-lg border border-[#E2E8F0] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Benefits (only if supplied)
              </label>
              <input
                type="text"
                value={benefits}
                onChange={(e) => setBenefits(e.target.value)}
                placeholder="Leave blank if none supplied"
                className="w-full h-9 px-3 rounded-lg border border-[#E2E8F0] text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Paste existing rough JD
            </label>
            <textarea
              rows={3}
              value={roughJd}
              onChange={(e) => setRoughJd(e.target.value)}
              placeholder="Paste raw role description or bullet points..."
              className="w-full p-3 rounded-lg border border-[#E2E8F0] text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Additional notes & hiring instructions
            </label>
            <textarea
              rows={2}
              value={additionalNotes}
              onChange={(e) => setAdditionalNotes(e.target.value)}
              placeholder="Work hours, team culture, interview stages, or application instructions..."
              className="w-full p-3 rounded-lg border border-[#E2E8F0] text-sm"
            />
          </div>

          <div className="pt-2 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={generating}
              onClick={() => void handleGenerate()}
              className="inline-flex items-center gap-2 h-10 px-4 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white text-sm font-medium disabled:opacity-60"
            >
              {generating ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : generated ? (
                <RefreshCw className="h-4 w-4" />
              ) : (
                <Sparkles className="h-4 w-4" />
              )}
              {generating ? 'Generating...' : generated ? 'Regenerate Post' : 'Generate Job Post'}
            </button>

            <button
              type="button"
              disabled={loadingPlatforms}
              onClick={() => void handleRecommendPlatforms()}
              className="inline-flex items-center gap-2 h-10 px-4 rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] hover:bg-[#F1F5F9] text-sm font-medium text-[#0F172A] disabled:opacity-60"
            >
              {loadingPlatforms ? (
                <Loader2 className="h-4 w-4 animate-spin text-[#4F46E5]" />
              ) : (
                <Globe className="h-4 w-4 text-[#4F46E5]" />
              )}
              Recommend Platforms
            </button>
          </div>
        </section>

        {/* RIGHT PANE: Generated Job Posting Preview */}
        <section className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-[#E2E8F0]">
            <h2 className="text-sm font-semibold text-[#0F172A]">Generated Posting Preview</h2>

            {generated && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setEditMode((v) => !v)}
                  className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-[#E2E8F0] text-xs font-medium text-slate-700 hover:bg-[#F1F5F9]"
                >
                  <Pencil className="h-3.5 w-3.5" />
                  {editMode ? 'Preview' : 'Edit'}
                </button>
                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-[#E2E8F0] text-xs font-medium text-slate-700 hover:bg-[#F1F5F9]"
                >
                  {copied ? (
                    <Check className="h-3.5 w-3.5 text-[#065F46]" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {copied ? 'Copied' : 'Copy'}
                </button>
                <button
                  type="button"
                  onClick={handleDownloadPdf}
                  className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-[#E2E8F0] text-xs font-medium text-slate-700 hover:bg-[#F1F5F9]"
                >
                  <Download className="h-3.5 w-3.5" />
                  PDF
                </button>
                {activePostingId && (
                  <button
                    type="button"
                    disabled={updatingPosting}
                    onClick={() => void handleUpdateSavedPosting()}
                    className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-[#C7D2FE] bg-[#EEF2FF] hover:bg-[#E0E7FF] text-[#4F46E5] text-xs font-medium disabled:opacity-60"
                  >
                    {updatingPosting ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Save className="h-3.5 w-3.5" />
                    )}
                    Update Saved
                  </button>
                )}
                <button
                  type="button"
                  disabled={savingJob}
                  onClick={() => void handleSaveAsJobOpening()}
                  className="inline-flex items-center gap-1 h-8 px-3 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white text-xs font-medium disabled:opacity-60"
                >
                  {savingJob ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Save className="h-3.5 w-3.5" />
                  )}
                  Save as New Job
                </button>
              </div>
            )}
          </div>

          {generating ? (
            <div className="space-y-4 py-4">
              <div className="h-7 w-2/3 rounded bg-[#F1F5F9] animate-pulse" />
              <div className="h-20 rounded bg-[#F1F5F9] animate-pulse" />
              <div className="h-32 rounded bg-[#F1F5F9] animate-pulse" />
            </div>
          ) : !generated ? (
            <div className="py-16 px-4 text-center space-y-3">
              <p className="text-sm font-medium text-[#0F172A]">Ready to draft your job posting</p>
              <p className="text-xs text-slate-500 max-w-sm mx-auto leading-relaxed">
                Fill in your role details on the left or pick an existing job opening above, then click <strong>Generate Job Post</strong>. Salary and benefits are included strictly when you supply them — never fabricated.
              </p>
              <div className="pt-2 flex flex-wrap justify-center gap-2 text-[11px] text-slate-500">
                <span className="px-2 py-1 rounded bg-[#F8FAFC] border border-[#E2E8F0]">
                  Inclusive phrasing
                </span>
                <span className="px-2 py-1 rounded bg-[#F8FAFC] border border-[#E2E8F0]">
                  Full inline editing
                </span>
                <span className="px-2 py-1 rounded bg-[#F8FAFC] border border-[#E2E8F0]">
                  PDF export & copy
                </span>
                <span className="px-2 py-1 rounded bg-[#F8FAFC] border border-[#E2E8F0]">
                  Saved in Supabase
                </span>
              </div>
            </div>
          ) : editMode ? (
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Title</label>
                <input
                  type="text"
                  value={generated.professional_title}
                  onChange={(e) =>
                    setGenerated({ ...generated, professional_title: e.target.value })
                  }
                  className="w-full h-9 px-3 rounded-lg border border-[#E2E8F0] text-sm font-semibold"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Job Overview
                </label>
                <textarea
                  rows={3}
                  value={generated.job_overview}
                  onChange={(e) => setGenerated({ ...generated, job_overview: e.target.value })}
                  className="w-full p-2.5 rounded-lg border border-[#E2E8F0] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Role Description
                </label>
                <textarea
                  rows={3}
                  value={generated.role_description}
                  onChange={(e) =>
                    setGenerated({ ...generated, role_description: e.target.value })
                  }
                  className="w-full p-2.5 rounded-lg border border-[#E2E8F0] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Responsibilities (one per line)
                </label>
                <textarea
                  rows={4}
                  value={generated.responsibilities.join('\n')}
                  onChange={(e) =>
                    setGenerated({
                      ...generated,
                      responsibilities: e.target.value.split('\n').filter(Boolean),
                    })
                  }
                  className="w-full p-2.5 rounded-lg border border-[#E2E8F0] text-sm"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Required Skills (comma-separated)
                  </label>
                  <input
                    type="text"
                    value={generated.required_skills.join(', ')}
                    onChange={(e) =>
                      setGenerated({
                        ...generated,
                        required_skills: e.target.value
                          .split(',')
                          .map((s) => s.trim())
                          .filter(Boolean),
                      })
                    }
                    className="w-full h-9 px-3 rounded-lg border border-[#E2E8F0] text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Preferred Skills (comma-separated)
                  </label>
                  <input
                    type="text"
                    value={generated.preferred_skills.join(', ')}
                    onChange={(e) =>
                      setGenerated({
                        ...generated,
                        preferred_skills: e.target.value
                          .split(',')
                          .map((s) => s.trim())
                          .filter(Boolean),
                      })
                    }
                    className="w-full h-9 px-3 rounded-lg border border-[#E2E8F0] text-sm"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Experience Requirements
                  </label>
                  <input
                    type="text"
                    value={generated.experience_requirements}
                    onChange={(e) =>
                      setGenerated({ ...generated, experience_requirements: e.target.value })
                    }
                    className="w-full h-9 px-3 rounded-lg border border-[#E2E8F0] text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Salary Note (optional)
                  </label>
                  <input
                    type="text"
                    value={generated.salary_note || ''}
                    onChange={(e) =>
                      setGenerated({
                        ...generated,
                        salary_note: e.target.value.trim() ? e.target.value : null,
                      })
                    }
                    placeholder="Leave blank if undisclosed"
                    className="w-full h-9 px-3 rounded-lg border border-[#E2E8F0] text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Educational Requirements (one per line)
                </label>
                <textarea
                  rows={2}
                  value={generated.educational_requirements.join('\n')}
                  onChange={(e) =>
                    setGenerated({
                      ...generated,
                      educational_requirements: e.target.value
                        .split('\n')
                        .map((s) => s.trim())
                        .filter(Boolean),
                    })
                  }
                  className="w-full p-2.5 rounded-lg border border-[#E2E8F0] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Benefits (one per line, optional)
                </label>
                <textarea
                  rows={2}
                  value={generated.benefits.join('\n')}
                  onChange={(e) =>
                    setGenerated({
                      ...generated,
                      benefits: e.target.value
                        .split('\n')
                        .map((s) => s.trim())
                        .filter(Boolean),
                    })
                  }
                  className="w-full p-2.5 rounded-lg border border-[#E2E8F0] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Application Instructions
                </label>
                <textarea
                  rows={2}
                  value={generated.application_instructions}
                  onChange={(e) =>
                    setGenerated({ ...generated, application_instructions: e.target.value })
                  }
                  className="w-full p-2.5 rounded-lg border border-[#E2E8F0] text-sm"
                />
              </div>
            </div>
          ) : (
            <article className="space-y-4 text-sm text-slate-700 leading-relaxed">
              <div>
                <h3 className="text-xl font-semibold text-[#0F172A]">
                  {generated.professional_title}
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  {[companyName, location, employmentType, generated.experience_requirements]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </div>

              <div>
                <h4 className="text-xs font-semibold text-[#0F172A] mb-1">Overview</h4>
                <p>{generated.job_overview}</p>
              </div>

              <div>
                <h4 className="text-xs font-semibold text-[#0F172A] mb-1">Role Description</h4>
                <p>{generated.role_description}</p>
              </div>

              <div>
                <h4 className="text-xs font-semibold text-[#0F172A] mb-1">Responsibilities</h4>
                <ul className="list-disc pl-5 space-y-1">
                  {generated.responsibilities.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <h4 className="text-xs font-semibold text-[#0F172A] mb-1">Required Skills</h4>
                  <ul className="list-disc pl-5 space-y-0.5 text-xs">
                    {generated.required_skills.map((s, i) => (
                      <li key={i}>{s}</li>
                    ))}
                  </ul>
                </div>
                {generated.preferred_skills.length > 0 && (
                  <div>
                    <h4 className="text-xs font-semibold text-[#0F172A] mb-1">Preferred Skills</h4>
                    <ul className="list-disc pl-5 space-y-0.5 text-xs">
                      {generated.preferred_skills.map((s, i) => (
                        <li key={i}>{s}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              {generated.educational_requirements.length > 0 && (
                <div>
                  <h4 className="text-xs font-semibold text-[#0F172A] mb-1">Education</h4>
                  <ul className="list-disc pl-5 space-y-0.5 text-xs">
                    {generated.educational_requirements.map((e, i) => (
                      <li key={i}>{e}</li>
                    ))}
                  </ul>
                </div>
              )}

              {generated.salary_note && (
                <div>
                  <h4 className="text-xs font-semibold text-[#0F172A] mb-1">Compensation</h4>
                  <p className="text-xs">{generated.salary_note}</p>
                </div>
              )}

              {generated.benefits.length > 0 && (
                <div>
                  <h4 className="text-xs font-semibold text-[#0F172A] mb-1">Benefits</h4>
                  <ul className="list-disc pl-5 space-y-0.5 text-xs">
                    {generated.benefits.map((b, i) => (
                      <li key={i}>{b}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="pt-3 border-t border-[#F1F5F9]">
                <h4 className="text-xs font-semibold text-[#0F172A] mb-1">How to Apply</h4>
                <p className="text-xs text-slate-600">{generated.application_instructions}</p>
              </div>
            </article>
          )}
        </section>
      </div>

      {/* MODULE 5: Recruitment Platform Recommendations */}
      <section className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-[#0F172A]">
              Recruitment Platform Recommendations
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Matched strictly against the verified Supabase platform catalog ({catalog.length || 7}{' '}
              channels). No automatic external publishing is claimed.
              {persistedRecJobTitle && (
                <span className="ml-1.5 text-[#065F46] font-medium">
                  · Saved to: {persistedRecJobTitle}
                </span>
              )}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {recommendations.length > 0 && (
              <button
                type="button"
                onClick={() => setComparePlatformMode((v) => !v)}
                className="h-8 px-3 rounded-lg border border-[#E2E8F0] text-xs font-medium text-slate-700 hover:bg-[#F1F5F9]"
              >
                {comparePlatformMode ? 'Card View' : 'Compare Table'}
              </button>
            )}
            <button
              type="button"
              disabled={loadingPlatforms}
              onClick={() => void handleRecommendPlatforms()}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white text-xs font-medium disabled:opacity-60"
            >
              {loadingPlatforms ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Globe className="h-3.5 w-3.5" />
              )}
              {recommendations.length > 0 ? 'Refresh Matches' : 'Match Platforms'}
            </button>
          </div>
        </div>

        {loadingPlatforms ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="h-44 rounded-lg bg-[#F1F5F9] animate-pulse" />
            ))}
          </div>
        ) : recommendations.length === 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {catalog.map((p) => {
              const siteUrl = safeExternalUrl(p.official_url);
              const postUrl = safeExternalUrl(p.posting_url);
              return (
                <div key={p.id} className="rounded-lg border border-[#E2E8F0] p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-[#0F172A]">{p.platform_name}</h3>
                    <span className="text-[11px] text-slate-500">
                      {p.geographic_coverage.split(' ')[0]}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 line-clamp-2">{p.audience}</p>
                  <div className="pt-1 flex items-center gap-3 text-xs">
                    {siteUrl && (
                      <a
                        href={siteUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-slate-600 hover:text-[#0F172A] inline-flex items-center gap-1"
                      >
                        Site <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                    {postUrl && (
                      <a
                        href={postUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[#4F46E5] hover:text-[#4338CA] inline-flex items-center gap-1 font-medium"
                      >
                        Post a job <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ) : comparePlatformMode ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#E2E8F0] text-left text-slate-500">
                  <th className="py-2.5 pr-4 font-medium">Platform</th>
                  <th className="py-2.5 px-3 font-medium">Suitability</th>
                  <th className="py-2.5 px-3 font-medium">Target Audience Fit</th>
                  <th className="py-2.5 px-3 font-medium">Pricing Note</th>
                  <th className="py-2.5 px-3 font-medium">Verified</th>
                  <th className="py-2.5 pl-3 text-right font-medium">Links</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F9]">
                {recommendations.map((rec) => {
                  const postUrl = safeExternalUrl(rec.posting_url);
                  return (
                    <tr key={rec.platform_id}>
                      <td className="py-3 pr-4 font-semibold text-[#0F172A]">
                        {rec.platform_name}
                      </td>
                      <td className="py-3 px-3 font-mono font-semibold tabular-nums text-[#0F172A]">
                        {rec.suitability_rating}% · {rec.suitability_tier}
                      </td>
                      <td className="py-3 px-3 text-slate-600 max-w-xs">
                        {rec.target_audience_fit}
                      </td>
                      <td className="py-3 px-3 text-slate-600 max-w-[200px]">
                        {rec.verified_pricing || 'Check official portal'}
                      </td>
                      <td className="py-3 px-3 text-slate-500 tabular-nums whitespace-nowrap">
                        {rec.last_verified_at}
                      </td>
                      <td className="py-3 pl-3 text-right whitespace-nowrap">
                        {postUrl && (
                          <a
                            href={postUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-medium text-[#4F46E5] hover:text-[#4338CA]"
                          >
                            Post Job <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {recommendations.map((rec) => {
              const siteUrl = safeExternalUrl(rec.official_url);
              const postUrl = safeExternalUrl(rec.posting_url);
              return (
                <article
                  key={rec.platform_id}
                  className="rounded-lg border border-[#E2E8F0] p-4 flex flex-col justify-between space-y-3"
                >
                  <div className="space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-semibold text-[#0F172A]">
                          {rec.platform_name}
                        </h3>
                        <p className="text-xs text-slate-500">{rec.suitability_tier}</p>
                      </div>
                      <span className="font-mono font-semibold tabular-nums text-base text-[#4F46E5]">
                        {rec.suitability_rating}%
                      </span>
                    </div>

                    <p className="text-xs text-slate-600 leading-relaxed">
                      {rec.target_audience_fit}
                    </p>

                    <ul className="space-y-1 text-xs text-slate-700">
                      {rec.match_reasons.slice(0, 3).map((r, i) => (
                        <li key={i}>• {r}</li>
                      ))}
                    </ul>

                    <div className="pt-2 border-t border-[#F1F5F9] space-y-1 text-[11px] text-slate-500">
                      <p>
                        <strong className="text-slate-700">Limitations:</strong>{' '}
                        {rec.limitations.slice(0, 2).join('; ')}
                      </p>
                      <p>
                        <strong className="text-slate-700">Pricing:</strong>{' '}
                        {rec.verified_pricing || 'Verify on official portal'}
                      </p>
                      <p className="tabular-nums">Last verified: {rec.last_verified_at}</p>
                    </div>
                  </div>

                  <div className="pt-2 flex items-center gap-4 text-xs border-t border-[#F1F5F9]">
                    {siteUrl && (
                      <a
                        href={siteUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-slate-600 hover:text-[#0F172A] inline-flex items-center gap-1"
                      >
                        Official site <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                    {postUrl && (
                      <a
                        href={postUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[#4F46E5] hover:text-[#4338CA] inline-flex items-center gap-1 font-medium"
                      >
                        Post job URL <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
