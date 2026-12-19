import { AlertCircle, CheckCircle2, Loader2, RefreshCw, X } from 'lucide-react';

export interface DemoStageItem {
  id: string;
  label: string;
  status: 'pending' | 'running' | 'done' | 'error';
  detail?: string;
}

interface DemoProgressModalProps {
  open: boolean;
  running: boolean;
  stages: DemoStageItem[];
  summary: string | null;
  error: string | null;
  onRetry: () => void;
  onClose: () => void;
}

export function DemoProgressModal({
  open,
  running,
  stages,
  summary,
  error,
  onRetry,
  onClose,
}: DemoProgressModalProps) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4" role="dialog" aria-modal="true">
      <div className="fixed inset-0 bg-slate-900/40" onClick={running ? undefined : onClose} />
      <div className="relative z-10 w-full max-w-lg bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl shadow-xl overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#E2E8F0]">
          <div>
            <h2 className="text-base font-semibold text-[#0F172A]">Sample Demo Pipeline</h2>
            <p className="text-xs text-slate-500">
              Runs the real PDF upload, extraction, Gemini analysis, and scoring engine.
            </p>
          </div>
          {!running && (
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-[#F1F5F9]"
              aria-label="Close demo progress"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        <div className="p-6 space-y-4">
          <ul className="space-y-3">
            {stages.map((stage) => (
              <li key={stage.id} className="flex items-start gap-3">
                <div className="mt-0.5 shrink-0">
                  {stage.status === 'done' ? (
                    <CheckCircle2 className="h-4.5 w-4.5 text-[#065F46]" />
                  ) : stage.status === 'running' ? (
                    <Loader2 className="h-4.5 w-4.5 text-[#4F46E5] animate-spin" />
                  ) : stage.status === 'error' ? (
                    <AlertCircle className="h-4.5 w-4.5 text-[#991B1B]" />
                  ) : (
                    <span className="block h-4 w-4 rounded-full border-2 border-[#E2E8F0] mt-0.5" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p
                    className={`text-sm font-medium ${
                      stage.status === 'error'
                        ? 'text-[#991B1B]'
                        : stage.status === 'done'
                        ? 'text-[#0F172A]'
                        : stage.status === 'running'
                        ? 'text-[#4F46E5]'
                        : 'text-slate-400'
                    }`}
                  >
                    {stage.label}
                  </p>
                  {stage.detail && (
                    <p className="mt-0.5 text-xs text-slate-600 leading-relaxed">{stage.detail}</p>
                  )}
                </div>
              </li>
            ))}
          </ul>

          {error && (
            <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs text-[#991B1B]">
              {error}
            </div>
          )}

          {summary && !error && (
            <div className="rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] px-3.5 py-2.5 text-xs text-[#065F46]">
              {summary}
            </div>
          )}
        </div>

        <div className="px-6 py-3.5 bg-[#F8FAFC] border-t border-[#E2E8F0] flex items-center justify-end gap-2">
          {!running && error && (
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white text-xs font-medium"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Retry Demo
            </button>
          )}
          {!running && (
            <button
              type="button"
              onClick={onClose}
              className="h-8 px-3.5 rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] hover:bg-[#F1F5F9] text-xs font-medium text-slate-700"
            >
              {error ? 'Close' : 'View Screener Results'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
