import { AlertCircle, AlertTriangle, CheckCircle2 } from 'lucide-react';
import type { RecommendationLabel } from '../types';

export function RecommendationBadge({
  recommendation,
  compact = false,
}: {
  recommendation: RecommendationLabel;
  compact?: boolean;
}) {
  if (recommendation === 'Strong Fit') {
    return (
      <span
        className={`inline-flex items-center gap-1.5 rounded-md font-medium whitespace-nowrap shrink-0 bg-[#ECFDF5] text-[#065F46] ${
          compact ? 'px-2 py-0.5 text-xs' : 'px-2.5 py-1 text-xs'
        }`}
        title="Screening recommendation based on weighted resume evidence"
      >
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        Strong Fit
      </span>
    );
  }

  if (recommendation === 'Potential') {
    return (
      <span
        className={`inline-flex items-center gap-1.5 rounded-md font-medium whitespace-nowrap shrink-0 bg-[#FFFBEB] text-[#92400E] ${
          compact ? 'px-2 py-0.5 text-xs' : 'px-2.5 py-1 text-xs'
        }`}
        title="Screening recommendation based on weighted resume evidence"
      >
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        Potential
      </span>
    );
  }

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md font-medium whitespace-nowrap shrink-0 bg-[#FEF2F2] text-[#991B1B] ${
        compact ? 'px-2 py-0.5 text-xs' : 'px-2.5 py-1 text-xs'
      }`}
      title="Screening recommendation — recruiter retains final decision authority"
    >
      <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      Skip
    </span>
  );
}
