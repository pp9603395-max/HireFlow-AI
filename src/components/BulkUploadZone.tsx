import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileText,
  History,
  Loader2,
  RefreshCw,
  Trash2,
  Upload,
  UploadCloud,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState, type DragEvent } from 'react';
import { apiFetch, formatFileSize, formatRelativeDate } from '../lib/api';
import { supabase } from '../lib/supabase';
import {
  CLIENT_MAX_BATCH_FILES,
  validateResumeFileClient,
} from '../lib/validation';
import type { ResumeBatch } from '../types';
import { useToast } from './Toast';

type QueueItemStatus =
  | 'validating'
  | 'ready'
  | 'invalid'
  | 'uploading'
  | 'extracting'
  | 'uploaded'
  | 'duplicate'
  | 'failed';

interface QueueItem {
  id: string;
  file: File;
  status: QueueItemStatus;
  progress: number;
  error?: string;
}

interface BulkUploadZoneProps {
  selectedJobId: string;
  disabled?: boolean;
  refreshToken: number;
  onRequireJob: () => void;
  onUploadComplete: (uploadedCandidateIds?: string[]) => Promise<void>;
}

function uploadSingleFileWithProgress(params: {
  url: string;
  file: File;
  jobId: string;
  batchId: string | null;
  token: string | null;
  onProgress: (percent: number) => void;
  onXhrCreated: (xhr: XMLHttpRequest) => void;
}): Promise<{
  ok: boolean;
  duplicate?: boolean;
  cancelled?: boolean;
  error?: string;
  fileName: string;
  candidateId?: string;
}> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    params.onXhrCreated(xhr);
    xhr.open('POST', params.url, true);

    if (params.token) {
      xhr.setRequestHeader('Authorization', `Bearer ${params.token}`);
    }

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        const pct = Math.min(99, Math.round((event.loaded / event.total) * 100));
        params.onProgress(pct);
      }
    };

    xhr.onload = () => {
      params.onProgress(100);
      let payload: {
        ok?: boolean;
        duplicate?: boolean;
        error?: string;
        fileName?: string;
        candidate?: { id?: string };
      } | null = null;
      try {
        payload = JSON.parse(xhr.responseText || '{}');
      } catch {
        payload = null;
      }

      if (xhr.status >= 200 && xhr.status < 300 && payload?.ok) {
        resolve({
          ok: true,
          fileName: params.file.name,
          candidateId: payload.candidate?.id,
        });
      } else {
        resolve({
          ok: false,
          duplicate: Boolean(payload?.duplicate) || xhr.status === 409,
          fileName: params.file.name,
          error: payload?.error || `Upload failed with status ${xhr.status}.`,
        });
      }
    };

    xhr.onabort = () => {
      resolve({
        ok: false,
        cancelled: true,
        fileName: params.file.name,
        error: 'Upload cancelled by user.',
      });
    };

    xhr.onerror = () => {
      resolve({
        ok: false,
        fileName: params.file.name,
        error: 'Network error while uploading file. Please retry.',
      });
    };

    const formData = new FormData();
    formData.append('jobId', params.jobId);
    if (params.batchId) formData.append('batchId', params.batchId);
    formData.append('file', params.file);
    xhr.send(formData);
  });
}

export function BulkUploadZone({
  selectedJobId,
  disabled = false,
  refreshToken,
  onRequireJob,
  onUploadComplete,
}: BulkUploadZoneProps) {
  const { notify } = useToast();
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);

  const [dragOver, setDragOver] = useState(false);
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [uploading, setUploading] = useState(false);
  const [activeBatchId, setActiveBatchId] = useState<string | null>(null);

  const activeXhrRef = useRef<XMLHttpRequest | null>(null);
  const cancelRequestedRef = useRef(false);

  const [historyOpen, setHistoryOpen] = useState(false);
  const [batches, setBatches] = useState<ResumeBatch[]>([]);
  const [loadingBatches, setLoadingBatches] = useState(false);

  const fetchBatches = useCallback(async () => {
    if (!selectedJobId) {
      setBatches([]);
      return;
    }
    setLoadingBatches(true);
    try {
      const data = await apiFetch<ResumeBatch[]>(
        `/api/resumes/batches?jobId=${encodeURIComponent(selectedJobId)}`
      );
      setBatches(data);
    } catch {
      // Non-fatal; batch history table stays empty if unreachable
    } finally {
      setLoadingBatches(false);
    }
  }, [selectedJobId]);

  useEffect(() => {
    void fetchBatches();
  }, [fetchBatches, refreshToken]);

  // Clear queue when switching jobs
  useEffect(() => {
    setQueue([]);
    setActiveBatchId(null);
  }, [selectedJobId]);

  async function addFilesToQueue(fileList: FileList | File[]) {
    if (!selectedJobId) {
      onRequireJob();
      return;
    }

    const incoming = Array.from(fileList);
    if (incoming.length === 0) return;

    const remainingSlots = Math.max(0, CLIENT_MAX_BATCH_FILES - queue.length);
    const accepted = incoming.slice(0, remainingSlots);
    const overflowCount = incoming.length - accepted.length;

    if (overflowCount > 0) {
      notify(
        `Batch limit is ${CLIENT_MAX_BATCH_FILES} files. ${overflowCount} extra file(s) were skipped.`,
        'error'
      );
    }

    const placeholders: QueueItem[] = accepted.map((file) => ({
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}_${file.name}`,
      file,
      status: 'validating',
      progress: 0,
    }));

    setQueue((prev) => [...prev, ...placeholders]);

    for (const item of placeholders) {
      const check = await validateResumeFileClient(item.file);
      setQueue((prev) =>
        prev.map((q) =>
          q.id === item.id
            ? check.valid
              ? { ...q, status: 'ready', error: undefined }
              : { ...q, status: 'invalid', error: check.error }
            : q
        )
      );
    }
  }

  function removeItem(id: string) {
    setQueue((prev) => prev.filter((item) => item.id !== id));
  }

  function clearQueue() {
    setQueue([]);
    setActiveBatchId(null);
    if (inputRef.current) inputRef.current.value = '';
  }

  async function uploadItems(targetItems: QueueItem[]) {
    if (!selectedJobId || uploading || targetItems.length === 0) return;

    setUploading(true);
    let batchId = activeBatchId;
    try {
      if (!batchId) {
        const createdBatch = await apiFetch<ResumeBatch>('/api/resumes/batches', {
          method: 'POST',
          body: JSON.stringify({
            jobId: selectedJobId,
            batchName: `Upload ${new Date().toLocaleString([], {
              month: 'short',
              day: 'numeric',
              hour: '2-digit',
              minute: '2-digit',
            })}`,
            totalFiles: targetItems.length,
          }),
        });
        batchId = createdBatch.id;
        setActiveBatchId(batchId);
      }
    } catch {
      batchId = null;
    }

    cancelRequestedRef.current = false;
    let processed = 0;
    let failed = 0;
    const uploadedCandidateIds: string[] = [];

    for (const item of targetItems) {
      if (cancelRequestedRef.current) break;

      let token: string | null = null;
      if (supabase) {
        const { data } = await supabase.auth.getSession();
        token = data.session?.access_token ?? null;
      }

      setQueue((prev) =>
        prev.map((q) =>
          q.id === item.id ? { ...q, status: 'uploading', progress: 0, error: undefined } : q
        )
      );

      const res = await uploadSingleFileWithProgress({
        url: '/api/resumes/upload',
        file: item.file,
        jobId: selectedJobId,
        batchId,
        token,
        onXhrCreated: (xhr) => {
          activeXhrRef.current = xhr;
        },
        onProgress: (pct) => {
          setQueue((prev) =>
            prev.map((q) =>
              q.id === item.id
                ? {
                    ...q,
                    progress: pct,
                    status: pct >= 100 ? 'extracting' : 'uploading',
                  }
                : q
            )
          );
        },
      });
      activeXhrRef.current = null;

      if (res.cancelled) {
        setQueue((prev) =>
          prev.map((q) =>
            q.id === item.id ? { ...q, status: 'ready', progress: 0, error: 'Upload cancelled — click Upload to retry.' } : q
          )
        );
        break;
      }

      if (res.ok) {
        processed++;
        if (res.candidateId) uploadedCandidateIds.push(res.candidateId);
        setQueue((prev) =>
          prev.map((q) =>
            q.id === item.id ? { ...q, status: 'uploaded', progress: 100, error: undefined } : q
          )
        );
      } else {
        failed++;
        setQueue((prev) =>
          prev.map((q) =>
            q.id === item.id
              ? {
                  ...q,
                  status: res.duplicate ? 'duplicate' : 'failed',
                  progress: 100,
                  error: res.error,
                }
              : q
          )
        );
      }
    }

    if (batchId) {
      const updatedQueueTotals = await new Promise<{ total: number; ok: number; fail: number }>((resolve) => {
        setQueue((current) => {
          const okCount = current.filter((c) => c.status === 'uploaded').length;
          const failCount = current.filter((c) => c.status === 'failed' || c.status === 'duplicate').length;
          resolve({ total: okCount + failCount, ok: okCount, fail: failCount });
          return current;
        });
      });

      const finalStatus =
        updatedQueueTotals.fail === 0
          ? 'completed'
          : updatedQueueTotals.ok === 0
          ? 'failed'
          : 'partial_failure';

      await apiFetch(`/api/resumes/batches/${batchId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          totalFiles: updatedQueueTotals.total,
          processedFiles: updatedQueueTotals.ok,
          failedFiles: updatedQueueTotals.fail,
          status: finalStatus,
        }),
      }).catch(() => undefined);
    }

    setUploading(false);
    void fetchBatches();

    if (processed > 0) {
      notify(
        `Uploaded ${processed} resume(s)${failed > 0 ? ` (${failed} failed/duplicate)` : ''}. Running AI screening & ranking...`,
        'success'
      );
    } else if (failed > 0) {
      notify(`${failed} file(s) could not be uploaded. Inspect the error details and retry.`, 'error');
    }

    await onUploadComplete(uploadedCandidateIds);
  }

  function handleDrop(e: DragEvent<HTMLElement>) {
    e.preventDefault();
    e.stopPropagation();
    setDragOver(false);
    if (disabled || uploading) return;
    if (!selectedJobId) {
      onRequireJob();
      return;
    }
    if (e.dataTransfer.files?.length) {
      void addFilesToQueue(e.dataTransfer.files);
    }
  }

  const readyItems = queue.filter((q) => q.status === 'ready');
  const failedItems = queue.filter((q) => q.status === 'failed');
  const uploadedCount = queue.filter((q) => q.status === 'uploaded').length;
  const skippedCount = queue.filter((q) => q.status === 'duplicate' || q.status === 'invalid').length;

  return (
    <div className="space-y-3">
      {/* Native visually-hidden file input connected directly to the full-area label */}
      <input
        ref={inputRef}
        id={inputId}
        type="file"
        accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        multiple
        disabled={disabled || uploading}
        onChange={(e) => {
          const picked = e.target.files;
          if (picked && picked.length > 0) {
            void addFilesToQueue(picked);
          }
          // Reset value after reading so selecting the same file again still triggers onChange
          e.target.value = '';
        }}
        className="sr-only"
      />

      {/* Entire dropzone is a native <label> so clicking ANYWHERE opens the OS file picker */}
      {selectedJobId ? (
        <label
          htmlFor={inputId}
          onDragEnter={(e) => {
            e.preventDefault();
            if (!disabled && !uploading) setDragOver(true);
          }}
          onDragOver={(e) => {
            e.preventDefault();
            if (!disabled && !uploading) setDragOver(true);
          }}
          onDragLeave={(e) => {
            e.preventDefault();
            setDragOver(false);
          }}
          onDrop={handleDrop}
          className={`block rounded-lg border border-dashed px-5 py-6 text-center transition-colors select-none ${
            disabled || uploading
              ? 'border-[#CBD5E1] bg-[#F8FAFC] opacity-70 cursor-not-allowed'
              : dragOver
              ? 'border-[#4F46E5] bg-[#EEF2FF] cursor-pointer'
              : 'border-[#CBD5E1] bg-[#F8FAFC] hover:border-[#4F46E5] hover:bg-[#EEF2FF]/40 cursor-pointer'
          }`}
        >
          <div className="flex flex-col items-center justify-center gap-2 pointer-events-none">
            {uploading ? (
              <Loader2 className="h-6 w-6 animate-spin text-[#4F46E5]" />
            ) : (
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#EEF2FF] text-[#4F46E5]">
                <UploadCloud className="h-5 w-5" />
              </div>
            )}
            <div className="text-sm text-slate-700">
              {uploading ? (
                <span className="font-medium text-[#0F172A]">
                  Uploading resumes to private storage and extracting text...
                </span>
              ) : (
                <>
                  <span className="font-semibold text-[#4F46E5] underline-offset-2 hover:underline">
                    Select PDF or DOCX resumes
                  </span>{' '}
                  or drag and drop multiple files anywhere here
                </>
              )}
            </div>
            <p className="text-xs text-slate-500">
              PDF & DOCX · Max 10 MB per file · Up to {CLIENT_MAX_BATCH_FILES} files per batch · Validates file headers
            </p>
          </div>
        </label>
      ) : (
        <button
          type="button"
          onClick={onRequireJob}
          className="w-full block rounded-lg border border-dashed border-[#CBD5E1] bg-[#F8FAFC] hover:border-[#4F46E5] hover:bg-[#EEF2FF]/40 px-5 py-6 text-center transition-colors"
        >
          <div className="flex flex-col items-center justify-center gap-2">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#EEF2FF] text-[#4F46E5]">
              <UploadCloud className="h-5 w-5" />
            </div>
            <p className="text-sm font-medium text-[#0F172A]">
              Create or select a job opening to upload resumes
            </p>
            <p className="text-xs text-slate-500">
              Click here to create your first job opening, or click Load Sample Resumes.
            </p>
          </div>
        </button>
      )}

      {/* Selected Files Queue + Individual Progress Bars + Inline Retry */}
      {queue.length > 0 && (
        <div className="rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] overflow-hidden">
          <div className="px-4 py-2.5 bg-[#F8FAFC] border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-medium text-[#0F172A]">
              <span>Selected: {queue.length}</span>
              {uploadedCount > 0 && (
                <span className="text-[#065F46]">{uploadedCount} uploaded</span>
              )}
              {failedItems.length > 0 && (
                <span className="text-[#991B1B]">{failedItems.length} failed</span>
              )}
              {skippedCount > 0 && (
                <span className="text-[#92400E]">{skippedCount} skipped</span>
              )}
            </div>

            <div className="flex items-center gap-2">
              {failedItems.length > 0 && !uploading && (
                <button
                  type="button"
                  onClick={() => void uploadItems(failedItems)}
                  className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md border border-[#FECACA] bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#991B1B] font-medium"
                >
                  <RefreshCw className="h-3 w-3" />
                  Retry Failed ({failedItems.length})
                </button>
              )}

              {readyItems.length > 0 && !uploading && (
                <button
                  type="button"
                  onClick={() => void uploadItems(readyItems)}
                  className="inline-flex items-center gap-1.5 h-7 px-3 rounded-md bg-[#4F46E5] hover:bg-[#4338CA] text-white font-medium"
                >
                  <Upload className="h-3 w-3" />
                  Upload {readyItems.length} {readyItems.length === 1 ? 'Resume' : 'Resumes'}
                </button>
              )}

              {uploading && (
                <button
                  type="button"
                  onClick={() => {
                    cancelRequestedRef.current = true;
                    activeXhrRef.current?.abort();
                    notify('Upload cancelled.', 'info');
                  }}
                  className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md border border-[#FECACA] bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#991B1B] font-medium"
                >
                  <X className="h-3 w-3" />
                  Cancel Upload
                </button>
              )}

              {!uploading && (
                <button
                  type="button"
                  onClick={clearQueue}
                  className="h-7 px-2 rounded-md text-slate-500 hover:text-[#0F172A] hover:bg-[#F1F5F9]"
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          <ul className="divide-y divide-[#F1F5F9] max-h-72 overflow-y-auto">
            {queue.map((item) => (
              <li key={item.id} className="px-4 py-2.5 text-xs space-y-1.5">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    <FileText className="h-4 w-4 text-slate-400 shrink-0" />
                    <span className="font-medium text-[#0F172A] truncate">{item.file.name}</span>
                    <span className="text-slate-400 tabular-nums shrink-0">
                      {formatFileSize(item.file.size)}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {item.status === 'validating' && (
                      <span className="text-slate-500">Validating...</span>
                    )}
                    {item.status === 'ready' && (
                      <span className="text-[#4F46E5] font-medium">Ready</span>
                    )}
                    {item.status === 'uploading' && (
                      <span className="font-mono tabular-nums text-[#4F46E5]">
                        {item.progress}%
                      </span>
                    )}
                    {item.status === 'extracting' && (
                      <span className="inline-flex items-center gap-1 text-[#4F46E5]">
                        <Loader2 className="h-3 w-3 animate-spin" />
                        Extracting text...
                      </span>
                    )}
                    {item.status === 'uploaded' && (
                      <span className="inline-flex items-center gap-1 text-[#065F46] font-medium">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Uploaded
                      </span>
                    )}
                    {item.status === 'duplicate' && (
                      <span className="text-[#92400E] font-medium">Duplicate</span>
                    )}
                    {item.status === 'invalid' && (
                      <span className="text-[#991B1B] font-medium">Invalid</span>
                    )}
                    {item.status === 'failed' && !uploading && (
                      <button
                        type="button"
                        onClick={() => void uploadItems([item])}
                        className="inline-flex items-center gap-1 text-[#991B1B] hover:underline font-medium"
                      >
                        <RefreshCw className="h-3 w-3" />
                        Retry
                      </button>
                    )}

                    {!uploading && (
                      <button
                        type="button"
                        onClick={() => removeItem(item.id)}
                        className="p-1 rounded text-slate-400 hover:text-[#991B1B] hover:bg-[#FEF2F2]"
                        aria-label={`Remove ${item.file.name}`}
                      >
                        {item.status === 'ready' ? (
                          <Trash2 className="h-3.5 w-3.5" />
                        ) : (
                          <X className="h-3.5 w-3.5" />
                        )}
                      </button>
                    )}
                  </div>
                </div>

                {(item.status === 'uploading' || item.status === 'extracting' || item.status === 'uploaded') && (
                  <div className="h-1.5 w-full rounded-full bg-[#F1F5F9] overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-150"
                      style={{
                        width: `${item.progress}%`,
                        backgroundColor: item.status === 'uploaded' ? '#065F46' : '#4F46E5',
                      }}
                    />
                  </div>
                )}

                {item.error && (
                  <p className="flex items-start gap-1 text-[11px] text-[#991B1B]">
                    <AlertCircle className="h-3 w-3 shrink-0 mt-0.5" />
                    <span>{item.error}</span>
                  </p>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Upload Batch History Toggle & Panel */}
      {selectedJobId && (
        <div className="border-t border-[#F1F5F9] pt-2.5">
          <button
            type="button"
            onClick={() => {
              setHistoryOpen((v) => !v);
              if (!historyOpen) void fetchBatches();
            }}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-[#0F172A]"
          >
            <History className="h-3.5 w-3.5 text-slate-400" />
            <span>Upload Batch History ({batches.length})</span>
            {historyOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>

          {historyOpen && (
            <div className="mt-2.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] overflow-x-auto">
              {loadingBatches ? (
                <div className="p-4 text-xs text-slate-500 flex items-center gap-2">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#4F46E5]" />
                  Loading batch history...
                </div>
              ) : batches.length === 0 ? (
                <p className="p-4 text-xs text-slate-500">No upload batches recorded for this job yet.</p>
              ) : (
                <table className="w-full min-w-[520px] text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-[#E2E8F0] text-left text-slate-500">
                      <th className="px-3 py-2 font-medium">Batch</th>
                      <th className="px-3 py-2 font-medium">Status</th>
                      <th className="px-3 py-2 font-medium text-right">Processed</th>
                      <th className="px-3 py-2 font-medium text-right">Failed</th>
                      <th className="px-3 py-2 font-medium text-right">Uploaded</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {batches.map((b) => (
                      <tr key={b.id}>
                        <td className="px-3 py-2 font-medium text-[#0F172A]">
                          {b.batch_name}
                          {b.is_sample && (
                            <span className="ml-2 text-[10px] font-semibold text-[#4F46E5]">
                              DEMO
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 capitalize text-slate-600">
                          {b.status.replace('_', ' ')}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-[#065F46]">
                          {b.processed_files}/{b.total_files}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-[#991B1B]">
                          {b.failed_files}
                        </td>
                        <td className="px-3 py-2 text-right text-slate-500 tabular-nums whitespace-nowrap">
                          {formatRelativeDate(b.created_at)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
