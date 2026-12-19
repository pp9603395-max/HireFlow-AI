import {
  Archive,
  Calendar,
  CheckCircle2,
  Clock,
  FileCheck2,
  FileEdit,
  PauseCircle,
  SearchCheck,
  Star,
  Upload,
  XCircle,
} from 'lucide-react';
import { normalizeStage, type JobStatus, type RecruitmentStage } from '../types';

const STAGE_STYLES: Record<RecruitmentStage, { color: string; bg: string; icon: typeof Upload }> = {
  Uploaded: { color: 'text-slate-600', bg: 'bg-slate-100', icon: Upload },
  Analyzed: { color: 'text-indigo-700', bg: 'bg-indigo-50', icon: SearchCheck },
  Shortlisted: { color: 'text-emerald-700', bg: 'bg-emerald-50', icon: Star },
  'Interview Scheduled': { color: 'text-blue-700', bg: 'bg-blue-50', icon: Calendar },
  'Interview Completed': { color: 'text-violet-700', bg: 'bg-violet-50', icon: FileCheck2 },
  Selected: { color: 'text-emerald-800', bg: 'bg-emerald-100', icon: CheckCircle2 },
  Rejected: { color: 'text-red-700', bg: 'bg-red-50', icon: XCircle },
};

export function StageBadge({ stage }: { stage: string | null | undefined }) {
  const normalized = normalizeStage(stage);
  const cfg = STAGE_STYLES[normalized];
  const Icon = cfg.icon;
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium whitespace-nowrap ${cfg.bg} ${cfg.color}`}>
      <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span>{normalized}</span>
    </span>
  );
}

const JOB_STATUS_STYLES: Record<JobStatus, { label: string; color: string; icon: typeof Clock }> = {
  draft: { label: 'Draft', color: 'text-slate-600', icon: FileEdit },
  open: { label: 'Open', color: 'text-emerald-700', icon: CheckCircle2 },
  paused: { label: 'Paused', color: 'text-amber-700', icon: PauseCircle },
  closed: { label: 'Closed', color: 'text-slate-500', icon: Archive },
};

export function JobStatusLabel({ status }: { status: JobStatus }) {
  const cfg = JOB_STATUS_STYLES[status] || JOB_STATUS_STYLES.draft;
  const Icon = cfg.icon;
  return (
    <span className={`inline-flex items-center gap-1 text-xs font-medium whitespace-nowrap ${cfg.color}`}>
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{cfg.label}</span>
    </span>
  );
}
