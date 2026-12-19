import { AlertTriangle, Loader2, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { apiFetch } from '../lib/api';
import type { Candidate } from '../types';
import { RecommendationBadge } from './RecommendationBadge';

interface CandidateCompareModalProps {
  candidateIds: string[];
  open: boolean;
  onClose: () => void;
  onRemove: (id: string) => void;
}

interface ComparisonRow {
  label: string;
  numericValue?: (c: Candidate) => number | null;
  render: (c: Candidate, isTop: boolean) => ReactNode;
}

export function CandidateCompareModal({
  candidateIds,
  open,
  onClose,
  onRemove,
}: CandidateCompareModalProps) {
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || candidateIds.length < 2) return;
    let active = true;
    setLoading(true);
    setError(null);

    apiFetch<{ candidates: Candidate[] }>('/api/candidates/compare', {
      method: 'POST',
      body: JSON.stringify({ candidateIds }),
    })
      .then((res) => {
        if (active) setCandidates(res.candidates);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load comparison.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [open, candidateIds]);

  if (!open) return null;

  const rows: ComparisonRow[] = [
    {
      label: 'Overall Match Score',
      numericValue: (c) => (c.latest_analysis ? Math.round(c.latest_analysis.overall_score) : null),
      render: (c, isTop) => (
        <span
          className={`font-mono font-semibold tabular-nums text-base ${
            isTop ? 'text-[#065F46]' : 'text-[#0F172A]'
          }`}
        >
          {c.latest_analysis ? `${Math.round(c.latest_analysis.overall_score)}%` : '—'}
          {isTop && <span className="ml-1.5 text-[10px] font-sans font-semibold">Highest</span>}
        </span>
      ),
    },
    {
      label: 'Required Skills Score',
      numericValue: (c) => (c.latest_analysis ? Math.round(c.latest_analysis.skill_score) : null),
      render: (c, isTop) => (
        <span className={`font-mono tabular-nums ${isTop ? 'font-semibold text-[#065F46]' : 'text-[#0F172A]'}`}>
          {c.latest_analysis ? `${Math.round(c.latest_analysis.skill_score)}%` : '—'}
        </span>
      ),
    },
    {
      label: 'Experience Score',
      numericValue: (c) => (c.latest_analysis ? Math.round(c.latest_analysis.experience_score) : null),
      render: (c, isTop) => (
        <span className={`font-mono tabular-nums ${isTop ? 'font-semibold text-[#065F46]' : 'text-[#0F172A]'}`}>
          {c.latest_analysis ? `${Math.round(c.latest_analysis.experience_score)}%` : '—'}
        </span>
      ),
    },
    {
      label: 'Project Relevance Score',
      numericValue: (c) => (c.latest_analysis ? Math.round(c.latest_analysis.project_score) : null),
      render: (c, isTop) => (
        <span className={`font-mono tabular-nums ${isTop ? 'font-semibold text-[#065F46]' : 'text-[#0F172A]'}`}>
          {c.latest_analysis ? `${Math.round(c.latest_analysis.project_score)}%` : '—'}
        </span>
      ),
    },
    {
      label: 'Education & Certs Score',
      numericValue: (c) => (c.latest_analysis ? Math.round(c.latest_analysis.education_score) : null),
      render: (c, isTop) => (
        <span className={`font-mono tabular-nums ${isTop ? 'font-semibold text-[#065F46]' : 'text-[#0F172A]'}`}>
          {c.latest_analysis ? `${Math.round(c.latest_analysis.education_score)}%` : '—'}
        </span>
      ),
    },
    {
      label: 'Preferred Skills Score',
      numericValue: (c) =>
        c.latest_analysis ? Math.round(c.latest_analysis.preferred_skill_score) : null,
      render: (c, isTop) => (
        <span className={`font-mono tabular-nums ${isTop ? 'font-semibold text-[#065F46]' : 'text-[#0F172A]'}`}>
          {c.latest_analysis ? `${Math.round(c.latest_analysis.preferred_skill_score)}%` : '—'}
        </span>
      ),
    },
    {
      label: 'Stage & Location',
      render: (c) => (
        <div className="text-xs text-slate-700 space-y-0.5">
          <div className="font-medium text-[#0F172A]">{c.current_stage}</div>
          <div className="text-slate-500">{c.extracted_data?.location || 'Location not specified'}</div>
        </div>
      ),
    },
    {
      label: 'Experience Summary',
      render: (c) => (
        <div className="text-xs leading-relaxed text-slate-700">
          <span className="font-mono font-medium tabular-nums">
            {c.latest_analysis?.evidence.experience_years_detected ??
              c.extracted_data?.total_experience_years ??
              'Unspecified'}
            {typeof (c.latest_analysis?.evidence.experience_years_detected ??
              c.extracted_data?.total_experience_years) === 'number'
              ? ' yrs'
              : ''}
          </span>
          {c.latest_analysis?.evidence.experience_summary && (
            <p className="mt-1 text-slate-600">{c.latest_analysis.evidence.experience_summary}</p>
          )}
        </div>
      ),
    },
    {
      label: 'Matched Required Skills',
      render: (c) => (
        <div className="text-xs text-slate-700 leading-relaxed">
          {c.latest_analysis?.matched_skills.length
            ? c.latest_analysis.matched_skills.map((s) => s.skill).join(', ')
            : 'None verified'}
        </div>
      ),
    },
    {
      label: 'Missing Requirements',
      render: (c) => (
        <div className="text-xs text-[#991B1B] leading-relaxed">
          {c.latest_analysis?.missing_skills.length
            ? c.latest_analysis.missing_skills.map((s) => s.skill).join(', ')
            : 'No required skills missing'}
        </div>
      ),
    },
    {
      label: 'Key Strengths',
      render: (c) => (
        <ul className="space-y-1 text-xs text-slate-700">
          {(c.latest_analysis?.strengths || []).length > 0 ? (
            (c.latest_analysis?.strengths || []).slice(0, 3).map((s, i) => (
              <li key={i}>• {s.title}</li>
            ))
          ) : (
            <li className="text-slate-400">Not analyzed yet</li>
          )}
        </ul>
      ),
    },
    {
      label: 'Skill Gaps & Concerns',
      render: (c) => (
        <ul className="space-y-1 text-xs text-slate-700">
          {(c.latest_analysis?.gaps || []).length > 0 ? (
            (c.latest_analysis?.gaps || []).slice(0, 4).map((g, i) => (
              <li key={i} className="leading-relaxed">
                <span
                  className={
                    g.severity === 'critical'
                      ? 'text-[#991B1B] font-medium'
                      : g.severity === 'moderate'
                      ? 'text-[#92400E] font-medium'
                      : 'text-slate-700 font-medium'
                  }
                >
                  • {g.title}
                </span>{' '}
                <span className="text-slate-500">({g.severity})</span>
              </li>
            ))
          ) : (
            <li className="text-slate-500">No major gaps flagged</li>
          )}
        </ul>
      ),
    },
    {
      label: 'Verification / Confidence Warnings',
      render: (c) =>
        (c.latest_analysis?.confidence_notes || []).length > 0 ? (
          <ul className="space-y-1 text-xs text-[#92400E]">
            {(c.latest_analysis?.confidence_notes || []).map((w, i) => (
              <li key={i} className="flex items-start gap-1">
                <AlertTriangle className="h-3 w-3 shrink-0 mt-0.5" />
                <span>{w}</span>
              </li>
            ))}
          </ul>
        ) : (
          <span className="text-xs text-slate-500">None flagged</span>
        ),
    },
    {
      label: 'Relevant Projects',
      render: (c) => (
        <ul className="space-y-1 text-xs text-slate-700">
          {c.latest_analysis?.evidence.relevant_projects.length ? (
            c.latest_analysis.evidence.relevant_projects.slice(0, 3).map((p, i) => (
              <li key={i}>
                <span className="font-medium">{p.name}</span> · {p.relevance}
              </li>
            ))
          ) : (
            <li className="text-slate-500">None listed</li>
          )}
        </ul>
      ),
    },
    {
      label: 'Education & Certifications',
      render: (c) => (
        <div className="space-y-1 text-xs text-slate-700">
          {(c.extracted_data?.education || []).length > 0 ? (
            (c.extracted_data?.education || []).map((e, i) => (
              <div key={i}>
                {e.degree || 'Degree unspecified'}
                {e.institution ? `, ${e.institution}` : ''}
              </div>
            ))
          ) : (
            <div className="text-slate-500">Education unspecified</div>
          )}
          {(c.extracted_data?.certifications || []).length > 0 && (
            <div className="text-slate-500">
              Certs: {c.extracted_data?.certifications.join(', ')}
            </div>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
      <div className="fixed inset-0 bg-slate-900/40" onClick={onClose} />
      <div className="relative z-10 w-full max-w-6xl max-h-[90vh] flex flex-col bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl shadow-xl">
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#E2E8F0]">
          <div>
            <h2 className="text-lg font-semibold text-[#0F172A]">Compare Candidates</h2>
            <p className="text-xs text-slate-500">
              Side-by-side evidence comparison across {candidateIds.length} selected candidates. Highlighted cells indicate the highest numeric score in that category.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-[#F1F5F9]"
            aria-label="Close comparison"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-auto p-6">
          {loading ? (
            <div className="flex items-center justify-center py-16 text-sm text-slate-500 gap-2">
              <Loader2 className="h-4 w-4 animate-spin text-[#4F46E5]" />
              Loading candidate profiles...
            </div>
          ) : error ? (
            <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-4 text-sm text-[#991B1B]">
              {error}
            </div>
          ) : (
            <table className="w-full min-w-[740px] border-collapse text-sm">
              <thead>
                <tr className="border-b border-[#E2E8F0]">
                  <th className="w-48 py-3 pr-4 text-left text-xs font-semibold text-slate-500 align-top">
                    Criterion
                  </th>
                  {candidates.map((c) => (
                    <th key={c.id} className="px-4 py-3 text-left align-top">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="font-semibold text-[#0F172A]">
                            {c.name}
                            {c.is_sample && (
                              <span className="ml-1.5 text-[10px] font-semibold text-[#4F46E5]">
                                DEMO
                              </span>
                            )}
                          </div>
                          <div className="mt-1 flex items-center gap-2">
                            {c.latest_analysis ? (
                              <RecommendationBadge
                                recommendation={c.latest_analysis.recommendation}
                                compact
                              />
                            ) : (
                              <span className="text-xs text-slate-500">Not analyzed</span>
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => onRemove(c.id)}
                          className="text-slate-400 hover:text-[#991B1B] p-1 rounded"
                          aria-label={`Remove ${c.name} from comparison`}
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F9]">
                {rows.map((row) => {
                  let maxVal: number | null = null;
                  let topCount = 0;
                  if (row.numericValue) {
                    const vals = candidates
                      .map((c) => row.numericValue!(c))
                      .filter((v): v is number => v !== null);
                    if (vals.length >= 2) {
                      const candidateMax = Math.max(...vals);
                      const countAtMax = vals.filter((v) => v === candidateMax).length;
                      if (candidateMax > 0 && countAtMax < vals.length) {
                        maxVal = candidateMax;
                        topCount = countAtMax;
                      }
                    }
                  }

                  return (
                    <tr key={row.label}>
                      <td className="py-3.5 pr-4 text-xs font-medium text-slate-500 align-top">
                        {row.label}
                      </td>
                      {candidates.map((c) => {
                        const val = row.numericValue ? row.numericValue(c) : null;
                        const isTop = maxVal !== null && topCount >= 1 && val === maxVal;
                        return (
                          <td
                            key={c.id}
                            className={`px-4 py-3.5 align-top transition-colors ${
                              isTop ? 'bg-[#ECFDF5]/80' : ''
                            }`}
                          >
                            {row.render(c, isTop)}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
