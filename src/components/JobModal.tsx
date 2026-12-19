import { Loader2, X } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { apiFetch } from '../lib/api';
import {
  DEFAULT_SCORING_WEIGHTS,
  DEFAULT_SCORE_THRESHOLDS,
  type Job,
  type JobStatus,
  type ScoreThresholds,
  type ScoringWeights,
} from '../types';
import { useToast } from './Toast';

interface JobModalProps {
  open: boolean;
  editingJob?: Job | null;
  defaultWeights?: ScoringWeights;
  defaultThresholds?: ScoreThresholds;
  defaultCompanyName?: string | null;
  onClose: () => void;
  onSaved: (job: Job) => void;
}

function splitList(raw: string): string[] {
  return raw
    .split(/[,\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function splitLines(raw: string): string[] {
  return raw
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function JobModal({
  open,
  editingJob,
  defaultWeights,
  defaultThresholds,
  defaultCompanyName,
  onClose,
  onSaved,
}: JobModalProps) {
  const { notify } = useToast();
  const [title, setTitle] = useState(editingJob?.title || '');
  const [companyName, setCompanyName] = useState(
    editingJob ? editingJob.company_name || '' : defaultCompanyName || ''
  );
  const [department, setDepartment] = useState(editingJob?.department || '');
  const [location, setLocation] = useState(editingJob?.location || '');
  const [employmentType, setEmploymentType] = useState(editingJob?.employment_type || 'Full-time');
  const [status, setStatus] = useState<JobStatus>(editingJob?.status || 'open');
  const [expMin, setExpMin] = useState(String(editingJob?.experience_min ?? 0));
  const [expMax, setExpMax] = useState(
    editingJob?.experience_max != null ? String(editingJob.experience_max) : ''
  );
  const [description, setDescription] = useState(editingJob?.description || '');
  const [responsibilities, setResponsibilities] = useState(
    (editingJob?.responsibilities || []).join('\n')
  );
  const [requiredSkills, setRequiredSkills] = useState((editingJob?.required_skills || []).join(', '));
  const [preferredSkills, setPreferredSkills] = useState((editingJob?.preferred_skills || []).join(', '));
  const [qualifications, setQualifications] = useState((editingJob?.qualifications || []).join('\n'));
  const [salaryInfo, setSalaryInfo] = useState(editingJob?.salary_info || '');
  const [benefits, setBenefits] = useState(editingJob?.benefits || '');
  const [hiringInstructions, setHiringInstructions] = useState(editingJob?.hiring_instructions || '');
  const [weights, setWeights] = useState<ScoringWeights>(
    editingJob?.scoring_weights
      ? { certifications: 0, ...editingJob.scoring_weights }
      : { ...(defaultWeights || DEFAULT_SCORING_WEIGHTS) }
  );
  const [thresholds, setThresholds] = useState<ScoreThresholds>(
    editingJob?.score_thresholds || { ...(defaultThresholds || DEFAULT_SCORE_THRESHOLDS) }
  );
  const [saving, setSaving] = useState(false);
  const [recalculating, setRecalculating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const weightTotal =
    weights.skills +
    weights.experience +
    weights.projects +
    weights.education +
    weights.preferredSkills +
    (weights.certifications ?? 0);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    if (!title.trim()) {
      setError('Job title is required.');
      return;
    }
    if (!description.trim()) {
      setError('Job description is required.');
      return;
    }

    const parsedMin = Math.max(0, parseInt(expMin, 10) || 0);
    const parsedMax = expMax.trim() ? Math.max(0, parseInt(expMax, 10) || 0) : null;
    if (parsedMax !== null && parsedMax < parsedMin) {
      setError('Maximum experience cannot be less than minimum experience.');
      return;
    }
    if (weightTotal <= 0) {
      setError('At least one scoring weight must be greater than 0.');
      return;
    }
    if (thresholds.strongFit <= thresholds.potential) {
      setError('Strong Fit threshold must be strictly greater than Potential threshold.');
      return;
    }
    if (thresholds.potential < 1 || thresholds.strongFit > 100) {
      setError('Score thresholds must be between 1 and 100.');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        title: title.trim(),
        company_name: companyName.trim() || null,
        department: department.trim() || null,
        location: location.trim() || null,
        employment_type: employmentType,
        status,
        experience_min: parsedMin,
        experience_max: parsedMax,
        description: description.trim(),
        responsibilities: splitLines(responsibilities),
        required_skills: splitList(requiredSkills),
        preferred_skills: splitList(preferredSkills),
        qualifications: splitLines(qualifications),
        salary_info: salaryInfo.trim() || null,
        benefits: benefits.trim() || null,
        hiring_instructions: hiringInstructions.trim() || null,
        scoring_weights: weights,
        score_thresholds: thresholds,
      };

      const saved = editingJob
        ? await apiFetch<Job>(`/api/jobs/${editingJob.id}`, {
            method: 'PUT',
            body: JSON.stringify(payload),
          })
        : await apiFetch<Job>('/api/jobs', {
            method: 'POST',
            body: JSON.stringify(payload),
          });

      let recalcWarning: string | null = null;
      if (editingJob) {
        setRecalculating(true);
        try {
          await apiFetch(`/api/jobs/${saved.id}/recalculate`, { method: 'POST' });
        } catch (recalcErr) {
          recalcWarning =
            recalcErr instanceof Error
              ? recalcErr.message
              : 'Existing candidate scores could not be recalculated automatically.';
        } finally {
          setRecalculating(false);
        }
      }

      if (recalcWarning) {
        notify(`Job updated, but recalculation failed: ${recalcWarning}`, 'error');
      } else {
        notify(
          editingJob ? 'Job updated and candidate scores recalculated.' : 'Job opening created.',
          'success'
        );
      }
      onSaved(saved);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save job opening.');
    } finally {
      setSaving(false);
      setRecalculating(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
      <div className="fixed inset-0 bg-slate-900/40" onClick={onClose} />
      <form
        onSubmit={handleSubmit}
        className="relative z-10 w-full max-w-2xl max-h-[90vh] flex flex-col bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl shadow-xl"
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#E2E8F0]">
          <h2 className="text-lg font-semibold text-[#0F172A]">
            {editingJob ? 'Edit Job Opening & Scoring Weights' : 'Create Job Opening'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-[#F1F5F9]"
            aria-label="Close job modal"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Job title *</label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Senior Frontend Engineer"
                className="w-full h-9 px-3 rounded-lg border border-[#E2E8F0] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as JobStatus)}
                className="w-full h-9 px-2.5 rounded-lg border border-[#E2E8F0] text-sm bg-[#FFFFFF]"
              >
                <option value="draft">Draft</option>
                <option value="open">Open</option>
                <option value="paused">Paused</option>
                <option value="closed">Closed</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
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
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Location</label>
              <input
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="Remote / Hybrid"
                className="w-full h-9 px-3 rounded-lg border border-[#E2E8F0] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Type</label>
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
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Min yrs</label>
                <input
                  type="number"
                  min={0}
                  value={expMin}
                  onChange={(e) => setExpMin(e.target.value)}
                  className="w-full h-9 px-2 rounded-lg border border-[#E2E8F0] text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Max yrs</label>
                <input
                  type="number"
                  min={0}
                  value={expMax}
                  onChange={(e) => setExpMax(e.target.value)}
                  placeholder="—"
                  className="w-full h-9 px-2 rounded-lg border border-[#E2E8F0] text-sm tabular-nums"
                />
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Job description *</label>
            <textarea
              required
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Summarize role scope, team context, and expectations..."
              className="w-full p-3 rounded-lg border border-[#E2E8F0] text-sm leading-relaxed"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Responsibilities (one per line)
            </label>
            <textarea
              rows={3}
              value={responsibilities}
              onChange={(e) => setResponsibilities(e.target.value)}
              placeholder="Build scalable frontend interfaces&#10;Collaborate on API contracts"
              className="w-full p-2.5 rounded-lg border border-[#E2E8F0] text-sm leading-relaxed"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Required skills (comma-separated)
              </label>
              <input
                type="text"
                value={requiredSkills}
                onChange={(e) => setRequiredSkills(e.target.value)}
                placeholder="React, TypeScript, Node.js, PostgreSQL"
                className="w-full h-9 px-3 rounded-lg border border-[#E2E8F0] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Preferred skills (comma-separated)
              </label>
              <input
                type="text"
                value={preferredSkills}
                onChange={(e) => setPreferredSkills(e.target.value)}
                placeholder="Docker, AWS, Redis"
                className="w-full h-9 px-3 rounded-lg border border-[#E2E8F0] text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Qualifications (one per line)
            </label>
            <textarea
              rows={2}
              value={qualifications}
              onChange={(e) => setQualifications(e.target.value)}
              placeholder="B.Tech/B.S. in Computer Science or equivalent practical experience"
              className="w-full p-2.5 rounded-lg border border-[#E2E8F0] text-sm"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Salary / Compensation (optional)
              </label>
              <input
                type="text"
                value={salaryInfo}
                onChange={(e) => setSalaryInfo(e.target.value)}
                placeholder="Only if confirmed"
                className="w-full h-9 px-3 rounded-lg border border-[#E2E8F0] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Benefits (optional)
              </label>
              <textarea
                rows={1}
                value={benefits}
                onChange={(e) => setBenefits(e.target.value)}
                placeholder="Health insurance, remote stipend..."
                className="w-full h-9 px-3 py-1.5 rounded-lg border border-[#E2E8F0] text-sm resize-y"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Hiring Instructions / Evaluation Focus (optional)
            </label>
            <textarea
              rows={2}
              value={hiringInstructions}
              onChange={(e) => setHiringInstructions(e.target.value)}
              placeholder="Internal notes on screening priorities, interview loop expectations, or must-have context..."
              className="w-full p-2.5 rounded-lg border border-[#E2E8F0] text-sm"
            />
          </div>

          {/* Configurable Scoring Weights (6 criteria) */}
          <div className="pt-3 border-t border-[#E2E8F0] space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#0F172A]">Scoring Weights</span>
              <span className="text-xs font-mono tabular-nums text-slate-500">
                Total: {Math.round(weightTotal)}% (auto-normalized)
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5">
              {(
                [
                  { key: 'skills', label: 'Skills' },
                  { key: 'experience', label: 'Experience' },
                  { key: 'projects', label: 'Projects' },
                  { key: 'education', label: 'Education' },
                  { key: 'preferredSkills', label: 'Preferred' },
                  { key: 'certifications', label: 'Certs' },
                ] as const
              ).map(({ key, label }) => (
                <div key={key}>
                  <label className="block text-[11px] text-slate-500 mb-1">{label} (%)</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={weights[key] ?? 0}
                    onChange={(e) =>
                      setWeights({ ...weights, [key]: Math.max(0, Number(e.target.value) || 0) })
                    }
                    className="w-full h-8 px-2 rounded-md border border-[#E2E8F0] text-xs font-mono tabular-nums"
                  />
                </div>
              ))}
            </div>

            <div className="pt-2">
              <span className="block text-xs font-semibold text-[#0F172A] mb-2">
                Recommendation Thresholds
              </span>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                <div>
                  <label className="block text-[11px] text-[#065F46] mb-1">
                    Strong Fit (≥ score)
                  </label>
                  <input
                    type="number"
                    min={2}
                    max={100}
                    value={thresholds.strongFit}
                    onChange={(e) =>
                      setThresholds({
                        ...thresholds,
                        strongFit: Math.max(2, Math.min(100, Number(e.target.value) || 0)),
                      })
                    }
                    className="w-full h-8 px-2 rounded-md border border-[#E2E8F0] font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#92400E] mb-1">
                    Potential (≥ score)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={99}
                    value={thresholds.potential}
                    onChange={(e) =>
                      setThresholds({
                        ...thresholds,
                        potential: Math.max(1, Math.min(99, Number(e.target.value) || 0)),
                      })
                    }
                    className="w-full h-8 px-2 rounded-md border border-[#E2E8F0] font-mono tabular-nums"
                  />
                </div>
                <div className="col-span-2 sm:col-span-1 flex items-end pb-1.5 text-[11px] text-slate-500">
                  Below {thresholds.potential}% → Skip
                </div>
              </div>
            </div>
          </div>

          {error && (
            <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]">
              {error}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 px-6 py-4 border-t border-[#E2E8F0]">
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-4 rounded-lg border border-[#E2E8F0] text-xs font-medium text-slate-700 hover:bg-[#F1F5F9]"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white text-xs font-medium disabled:opacity-60"
          >
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {recalculating ? 'Recalculating...' : editingJob ? 'Save Changes' : 'Create Job'}
          </button>
        </div>
      </form>
    </div>
  );
}
