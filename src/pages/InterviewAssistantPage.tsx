import { Copy, Download, Loader2, MessageSquareCode, Save, Sparkles, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useToast } from '../components/Toast';
import { apiFetch, formatRelativeDate } from '../lib/api';
import type { Candidate, InterviewQuestion, InterviewQuestionSet } from '../types';

export function InterviewAssistantPage({ refreshToken }: { refreshToken: number }) {
  const { notify } = useToast();
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [sets, setSets] = useState<InterviewQuestionSet[]>([]);
  const [loading, setLoading] = useState(true);

  const [selectedCandidateId, setSelectedCandidateId] = useState('');
  const [count, setCount] = useState(8);
  const [stageFocus, setStageFocus] = useState('Balanced Technical & Behavioral');
  const [generating, setGenerating] = useState(false);

  const [activeSetId, setActiveSetId] = useState<string | null>(null);
  const [activeQuestions, setActiveQuestions] = useState<InterviewQuestion[]>([]);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [candsData, setsRes] = await Promise.all([
        apiFetch<Candidate[]>('/api/candidates'),
        apiFetch<{ questionSets: InterviewQuestionSet[] }>('/api/interview-question-sets').catch(() => ({
          questionSets: [],
        })),
      ]);
      setCandidates(candsData || []);
      setSets(setsRes.questionSets || []);
      if (candsData?.length && !selectedCandidateId) {
        setSelectedCandidateId(candsData[0].id);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load interview assistant.', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify, selectedCandidateId]);

  useEffect(() => {
    void load();
  }, [load, refreshToken]);

  async function handleGenerate() {
    if (!selectedCandidateId) {
      notify('Select a candidate first.', 'error');
      return;
    }
    setGenerating(true);
    try {
      const res = await apiFetch<{ questions: InterviewQuestion[]; questionSet: InterviewQuestionSet | null }>(
        '/api/ai/workspace-interview-questions',
        {
          method: 'POST',
          body: JSON.stringify({
            candidateId: selectedCandidateId,
            count,
            stageFocus,
          }),
        }
      );
      setActiveQuestions(res.questions || []);
      setActiveSetId(res.questionSet?.id || null);
      notify(`Generated ${res.questions?.length || 0} tailored interview questions.`, 'success');
      void load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to generate questions.', 'error');
    } finally {
      setGenerating(false);
    }
  }

  async function handleSaveEdits() {
    if (!activeSetId || activeQuestions.length === 0) return;
    const setObj = sets.find((s) => s.id === activeSetId);
    const candId = setObj?.candidate_id || selectedCandidateId;
    if (!candId) return;
    setSaving(true);
    try {
      await apiFetch(`/api/candidates/${candId}/interview-questions/${activeSetId}`, {
        method: 'PUT',
        body: JSON.stringify({ questions: activeQuestions }),
      });
      notify('Saved edits to interview question set.', 'success');
      void load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save edits.', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteSet(set: InterviewQuestionSet) {
    try {
      await apiFetch(`/api/candidates/${set.candidate_id}/interview-questions/${set.id}`, {
        method: 'DELETE',
      });
      if (activeSetId === set.id) {
        setActiveSetId(null);
        setActiveQuestions([]);
      }
      notify('Question set deleted.', 'success');
      void load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to delete question set.', 'error');
    }
  }

  function formatAsText(): string {
    return activeQuestions
      .map(
        (q, i) =>
          `${i + 1}. [${q.category} | ${q.difficulty}]\nQ: ${q.question}\nRationale: ${q.rationale}\nWhat to listen for: ${q.what_to_listen_for}${
            q.evaluation_criteria ? `\nEvaluation criteria: ${q.evaluation_criteria}` : ''
          }${q.follow_up_questions?.length ? `\nFollow-ups:\n- ${q.follow_up_questions.join('\n- ')}` : ''}`
      )
      .join('\n\n---\n\n');
  }

  function handleCopyAll() {
    navigator.clipboard
      .writeText(formatAsText())
      .then(() => notify('Copied interview guide to clipboard.', 'success'))
      .catch(() => notify('Clipboard access blocked.', 'error'));
  }

  function handleExportTxt() {
    const blob = new Blob([formatAsText()], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `hireflow-interview-guide-${new Date().toISOString().slice(0, 10)}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-[#0F172A]">AI Interview Assistant</h1>
        <p className="text-xs text-slate-500 mt-0.5">
          Generate role- and resume-grounded interview guides with evaluation criteria and follow-up prompts. Edit, save, or export.
        </p>
      </div>

      {/* Controls */}
      <div className="rounded-xl border border-[#E2E8F0] bg-white p-4 grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
        <div className="md:col-span-2">
          <label className="block text-xs font-medium text-slate-700 mb-1">Candidate</label>
          <select
            value={selectedCandidateId}
            onChange={(e) => setSelectedCandidateId(e.target.value)}
            className="w-full h-9 px-3 rounded-lg border border-[#E2E8F0] bg-white text-xs"
          >
            <option value="">Select candidate...</option>
            {candidates.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} {c.latest_analysis ? `(${Math.round(c.latest_analysis.overall_score)}%)` : ''}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Stage Focus</label>
          <select
            value={stageFocus}
            onChange={(e) => setStageFocus(e.target.value)}
            className="w-full h-9 px-3 rounded-lg border border-[#E2E8F0] bg-white text-xs"
          >
            <option>Balanced Technical & Behavioral</option>
            <option>Technical Screening</option>
            <option>Coding & Problem-Solving</option>
            <option>System Design & Projects</option>
            <option>Hiring Manager & Culture</option>
          </select>
        </div>

        <div className="flex items-center gap-2">
          <select
            value={count}
            onChange={(e) => setCount(Number(e.target.value))}
            aria-label="Number of questions"
            className="h-9 px-2.5 rounded-lg border border-[#E2E8F0] bg-white text-xs font-mono"
          >
            {[6, 8, 10, 12].map((n) => (
              <option key={n} value={n}>
                {n} Qs
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={!selectedCandidateId || generating}
            onClick={() => void handleGenerate()}
            className="flex-1 inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white text-xs font-medium disabled:opacity-50"
          >
            {generating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
            Generate
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Saved Sets History */}
        <div className="rounded-xl border border-[#E2E8F0] bg-white overflow-hidden">
          <div className="px-4 py-3 border-b border-[#E2E8F0] text-xs font-semibold text-[#0F172A]">
            Saved Question Sets ({sets.length})
          </div>
          {loading ? (
            <div className="p-6 text-xs text-slate-500 flex items-center gap-2">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading...
            </div>
          ) : sets.length === 0 ? (
            <div className="p-6 text-xs text-slate-500 text-center">No saved question sets yet.</div>
          ) : (
            <div className="divide-y divide-[#F1F5F9] max-h-[520px] overflow-y-auto">
              {sets.map((s) => (
                <div
                  key={s.id}
                  onClick={() => {
                    setActiveSetId(s.id);
                    setActiveQuestions(s.questions || []);
                  }}
                  className={`p-3.5 cursor-pointer hover:bg-[#F8FAFC] flex items-start justify-between gap-2 ${
                    activeSetId === s.id ? 'bg-[#EEF2FF]/60' : ''
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-[#0F172A] truncate">
                      {s.candidate_name || 'Candidate'}
                    </div>
                    <div className="text-[11px] text-slate-500 truncate">
                      {s.job_title || 'Job'} · {s.questions?.length || 0} questions
                    </div>
                    <div className="text-[10px] text-slate-400 mt-0.5 tabular-nums">
                      {formatRelativeDate(s.created_at)}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleDeleteSet(s);
                    }}
                    className="p-1 text-slate-400 hover:text-red-600"
                    aria-label="Delete question set"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Active Editable Guide */}
        <div className="lg:col-span-2 rounded-xl border border-[#E2E8F0] bg-white overflow-hidden">
          <div className="px-4 py-3 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#0F172A]">
              Interview Guide ({activeQuestions.length} questions)
            </span>
            {activeQuestions.length > 0 && (
              <div className="flex items-center gap-2">
                {activeSetId && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSaveEdits()}
                    className="inline-flex items-center gap-1 h-7 px-2.5 rounded border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] text-[11px] font-medium text-slate-700"
                  >
                    <Save className="h-3 w-3" />
                    {saving ? 'Saving...' : 'Save Edits'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleCopyAll}
                  className="inline-flex items-center gap-1 h-7 px-2.5 rounded border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] text-[11px] font-medium text-slate-700"
                >
                  <Copy className="h-3 w-3" />
                  Copy
                </button>
                <button
                  type="button"
                  onClick={handleExportTxt}
                  className="inline-flex items-center gap-1 h-7 px-2.5 rounded border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] text-[11px] font-medium text-slate-700"
                >
                  <Download className="h-3 w-3" />
                  Export TXT
                </button>
              </div>
            )}
          </div>

          {activeQuestions.length === 0 ? (
            <div className="p-12 text-center">
              <MessageSquareCode className="h-6 w-6 text-slate-300 mx-auto mb-2" />
              <p className="text-sm font-medium text-[#0F172A]">No question set selected</p>
              <p className="text-xs text-slate-500 mt-1">
                Generate a tailored set for a candidate or pick one from saved history.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[#F1F5F9] max-h-[600px] overflow-y-auto p-4 space-y-4">
              {activeQuestions.map((q, idx) => (
                <div key={idx} className="pt-4 first:pt-0 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="font-semibold text-[#4F46E5]">
                      {idx + 1}. {q.category} · {q.difficulty}
                    </span>
                  </div>
                  <textarea
                    rows={2}
                    value={q.question}
                    onChange={(e) => {
                      const next = [...activeQuestions];
                      next[idx] = { ...next[idx], question: e.target.value };
                      setActiveQuestions(next);
                    }}
                    className="w-full p-2 rounded-lg border border-[#E2E8F0] text-xs font-medium text-[#0F172A]"
                  />
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-slate-600">
                    <div>
                      <span className="font-medium text-slate-700">Rationale:</span> {q.rationale}
                    </div>
                    <div>
                      <span className="font-medium text-slate-700">Listen for:</span> {q.what_to_listen_for}
                    </div>
                  </div>
                  {q.evaluation_criteria && (
                    <div className="text-[11px] text-slate-600">
                      <span className="font-medium text-slate-700">Evaluation criteria:</span> {q.evaluation_criteria}
                    </div>
                  )}
                  {q.follow_up_questions && q.follow_up_questions.length > 0 && (
                    <ul className="list-disc pl-4 text-[11px] text-slate-500 space-y-0.5">
                      {q.follow_up_questions.map((f, fi) => (
                        <li key={fi}>{f}</li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
