import { Loader2 } from 'lucide-react';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from 'react-router-dom';
import { DemoProgressModal, type DemoStageItem } from './components/DemoProgressModal';
import { Sidebar } from './components/Sidebar';
import { ToastProvider, useToast } from './components/Toast';
import { TopBar } from './components/TopBar';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { apiFetch } from './lib/api';
import { consumeOAuthReturnPath, isProtectedRoutePath, peekOAuthReturnPath } from './lib/routing';
import { AnalyticsPage } from './pages/AnalyticsPage';
import { AuthPage } from './pages/AuthPage';
import { CandidatesPage } from './pages/CandidatesPage';
import { CommunicationPage } from './pages/CommunicationPage';
import { ComparisonPage } from './pages/ComparisonPage';
import { InterviewAssistantPage } from './pages/InterviewAssistantPage';
import { InterviewsPage } from './pages/InterviewsPage';
import { JobPostPage } from './pages/JobPostPage';
import { JobsPage } from './pages/JobsPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { OverviewPage } from './pages/OverviewPage';
import { PlatformsPage } from './pages/PlatformsPage';
import { ResumeScreenerPage } from './pages/ResumeScreenerPage';
import { SettingsPage } from './pages/SettingsPage';
import { ShortlistPage } from './pages/ShortlistPage';
import type { Job } from './types';

function WorkspaceLoadingScreen() {
  return (
    <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center">
      <div className="flex items-center gap-2.5 text-sm text-slate-600">
        <Loader2 className="h-4 w-4 animate-spin text-[#4F46E5]" />
        Loading workspace...
      </div>
    </div>
  );
}

export function ProtectedRoute({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return <WorkspaceLoadingScreen />;
  }

  if (!user) {
    const hasOAuthError =
      /(?:^|[?&#])(?:error|error_description)=/.test(location.search) ||
      /(?:^|[?&#])(?:error|error_description)=/.test(location.hash);
    if (hasOAuthError) {
      return (
        <Navigate
          to={`/auth${location.search}${location.hash}`}
          state={{ from: { pathname: location.pathname } }}
          replace
        />
      );
    }
    return <Navigate to="/auth" state={{ from: location }} replace />;
  }

  return <>{children}</>;
}

function WorkspaceEntry() {
  const { user, loading } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    if (!loading && user) {
      const pendingTarget = peekOAuthReturnPath();
      if (pendingTarget) {
        const oauthTarget = consumeOAuthReturnPath();
        if (
          oauthTarget &&
          oauthTarget !== `${location.pathname}${location.search}${location.hash}`
        ) {
          navigate(oauthTarget, { replace: true });
        }
      }
    }
  }, [loading, user, location.pathname, location.search, location.hash, navigate]);

  if (loading) {
    return <WorkspaceLoadingScreen />;
  }

  if (!user && !isProtectedRoutePath(location.pathname)) {
    return <NotFoundPage isAuthenticated={false} />;
  }

  return (
    <ProtectedRoute>
      <WorkspaceShell />
    </ProtectedRoute>
  );
}

const INITIAL_DEMO_STAGES: DemoStageItem[] = [
  {
    id: 'upload',
    label: 'Create sample job & upload 4 real PDF resumes',
    status: 'pending',
  },
  {
    id: 'analyze',
    label: 'Run Gemini resume extraction & evidence scoring',
    status: 'pending',
  },
  {
    id: 'refresh',
    label: 'Refresh candidate rankings & analytics',
    status: 'pending',
  },
];

function WorkspaceShell() {
  const { notify } = useToast();
  const navigate = useNavigate();

  const [jobs, setJobs] = useState<Job[]>([]);
  const [selectedJobId, setSelectedJobId] = useState('');
  const [loadingSample, setLoadingSample] = useState(false);
  const [refreshToken, setRefreshToken] = useState(0);

  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      return localStorage.getItem('hireflow_sidebar_collapsed') === '1';
    } catch {
      return false;
    }
  });
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Sample Demo Progress Modal state
  const [demoModalOpen, setDemoModalOpen] = useState(false);
  const [demoStages, setDemoStages] = useState<DemoStageItem[]>(INITIAL_DEMO_STAGES);
  const [demoSummary, setDemoSummary] = useState<string | null>(null);
  const [demoError, setDemoError] = useState<string | null>(null);

  const bumpRefresh = useCallback(() => {
    setRefreshToken((t) => t + 1);
  }, []);

  const toggleSidebar = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('hireflow_sidebar_collapsed', next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  const refreshJobs = useCallback(async () => {
    try {
      const data = await apiFetch<Job[]>('/api/jobs');
      setJobs(data);
      setSelectedJobId((prev) => {
        if (prev && data.some((j) => j.id === prev)) return prev;
        return data[0]?.id || '';
      });
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load job openings.', 'error');
    }
  }, [notify]);

  useEffect(() => {
    void refreshJobs();
  }, [refreshJobs, refreshToken]);

  function updateDemoStage(
    id: string,
    patch: Partial<Pick<DemoStageItem, 'status' | 'detail'>>
  ) {
    setDemoStages((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  }

  async function handleLoadSample() {
    if (loadingSample) return;

    setLoadingSample(true);
    setDemoModalOpen(true);
    setDemoSummary(null);
    setDemoError(null);
    setDemoStages(INITIAL_DEMO_STAGES.map((s) => ({ ...s, status: 'pending', detail: undefined })));

    try {
      updateDemoStage('upload', {
        status: 'running',
        detail: 'Uploading PDF files to private Supabase Storage and parsing text...',
      });

      const res = await apiFetch<{
        job: Job;
        summary: { total: number; processed: number; duplicates?: number; failed: number };
        pendingCandidates?: Array<{ id: string; name: string; file_name: string; processing_status: string }>;
      }>('/api/resumes/sample', { method: 'POST' });

      const dupCount = res.summary.duplicates || 0;
      const uploadDetail = `Job "${res.job.title}" ready · ${res.summary.processed} newly uploaded${
        dupCount > 0 ? `, ${dupCount} already existed` : ''
      }${res.summary.failed > 0 ? `, ${res.summary.failed} failed` : ''}.`;

      if (res.summary.processed === 0 && dupCount === 0 && res.summary.failed > 0) {
        updateDemoStage('upload', { status: 'error', detail: uploadDetail });
        setDemoError('Could not upload sample PDF resumes. Verify Supabase Storage and retry.');
        return;
      }

      updateDemoStage('upload', { status: 'done', detail: uploadDetail });
      await refreshJobs();
      setSelectedJobId(res.job.id);
      bumpRefresh();

      const pending = res.pendingCandidates || [];
      let analyzedCount = 0;
      let failedCount = 0;
      const failureMessages: string[] = [];

      if (pending.length === 0) {
        updateDemoStage('analyze', {
          status: 'done',
          detail: 'All sample candidates were already analyzed earlier.',
        });
      } else {
        for (let i = 0; i < pending.length; i++) {
          const cand = pending[i];
          updateDemoStage('analyze', {
            status: 'running',
            detail: `Analyzing ${i + 1} of ${pending.length}: ${cand.name || cand.file_name}...`,
          });

          try {
            const analysisRes = await apiFetch<{
              analyzed: Array<{ candidateId: string; name: string; overall_score: number }>;
              failed: Array<{ candidateId: string; name: string; error: string }>;
            }>('/api/resumes/analyze', {
              method: 'POST',
              body: JSON.stringify({
                jobId: res.job.id,
                candidateIds: [cand.id],
              }),
            });

            if (analysisRes.analyzed.length > 0) {
              analyzedCount++;
              bumpRefresh();
            } else if (analysisRes.failed.length > 0) {
              failedCount++;
              failureMessages.push(`${cand.name}: ${analysisRes.failed[0].error}`);
            }
          } catch (err) {
            failedCount++;
            failureMessages.push(
              `${cand.name}: ${err instanceof Error ? err.message : 'Analysis failed.'}`
            );
          }
        }

        if (failedCount > 0 && analyzedCount === 0) {
          updateDemoStage('analyze', {
            status: 'error',
            detail: `Failed to analyze ${failedCount} candidate(s). ${failureMessages[0] || ''}`,
          });
          setDemoError(
            `Uploaded resumes successfully, but Gemini analysis failed: ${failureMessages[0] || 'Check GEMINI_API_KEY.'}`
          );
          await refreshJobs();
          setSelectedJobId(res.job.id);
          bumpRefresh();
          navigate('/screener');
          return;
        }

        updateDemoStage('analyze', {
          status: 'done',
          detail: `Analyzed ${analyzedCount} of ${pending.length} candidate(s)${
            failedCount > 0 ? ` (${failedCount} failed: ${failureMessages[0]})` : ' successfully.'
          }`,
        });
      }

      updateDemoStage('refresh', {
        status: 'running',
        detail: 'Updating job list, candidate scores, and dashboard analytics...',
      });

      await refreshJobs();
      setSelectedJobId(res.job.id);
      bumpRefresh();
      navigate('/screener');

      updateDemoStage('refresh', {
        status: 'done',
        detail: 'Workspace updated with live Supabase records.',
      });

      setDemoSummary(
        pending.length > 0
          ? `Demo ready: ${analyzedCount} candidate(s) analyzed and ranked under "${res.job.title}".`
          : `Demo ready: Viewing previously analyzed candidates under "${res.job.title}".`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to run sample demo pipeline.';
      setDemoError(msg);
      setDemoStages((prev) =>
        prev.map((s) => (s.status === 'running' ? { ...s, status: 'error', detail: msg } : s))
      );
    } finally {
      setLoadingSample(false);
    }
  }

  async function handleResetDemo() {
    try {
      const res = await apiFetch<{
        deleted: boolean;
        removed_candidates: number;
        storage_warning?: string | null;
      }>('/api/resumes/sample', { method: 'DELETE' });

      if (res.storage_warning) {
        notify(`Demo data removed, with warning: ${res.storage_warning}`, 'error');
      } else {
        notify(
          `Removed ${res.removed_candidates} sample resume(s) and [DEMO] job data.`,
          'success'
        );
      }

      setSelectedJobId('');
      await refreshJobs();
      bumpRefresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to reset demo data.', 'error');
    }
  }

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col">
      <Sidebar
        collapsed={sidebarCollapsed}
        onToggleCollapse={toggleSidebar}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        onOpenMobile={() => setMobileMenuOpen(true)}
        onLoadSample={handleLoadSample}
        loadingSample={loadingSample}
      />

      <div
        className={`flex-1 flex flex-col min-w-0 min-h-screen transition-[padding] duration-200 ${
          sidebarCollapsed ? 'lg:pl-[68px]' : 'lg:pl-60'
        }`}
      >
        <TopBar
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          refreshToken={refreshToken}
        />

        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 max-w-[1440px] w-full mx-auto">
          <Routes>
            <Route
              path="/"
              element={
                <OverviewPage
                  refreshToken={refreshToken}
                  onLoadSample={handleLoadSample}
                  loadingSample={loadingSample}
                />
              }
            />
            <Route
              path="/dashboard"
              element={
                <OverviewPage
                  refreshToken={refreshToken}
                  onLoadSample={handleLoadSample}
                  loadingSample={loadingSample}
                />
              }
            />
            <Route
              path="/jobs"
              element={<JobsPage refreshToken={refreshToken} onDataChanged={bumpRefresh} />}
            />
            <Route
              path="/screener"
              element={
                <ResumeScreenerPage
                  jobs={jobs}
                  selectedJobId={selectedJobId}
                  onSelectJob={setSelectedJobId}
                  onRefreshJobs={refreshJobs}
                  onLoadSample={handleLoadSample}
                  onResetDemo={handleResetDemo}
                  loadingSample={loadingSample}
                  refreshToken={refreshToken}
                />
              }
            />
            <Route
              path="/candidates"
              element={<CandidatesPage refreshToken={refreshToken} onDataChanged={bumpRefresh} />}
            />
            <Route
              path="/comparison"
              element={<ComparisonPage refreshToken={refreshToken} />}
            />
            <Route
              path="/shortlist"
              element={<ShortlistPage refreshToken={refreshToken} onDataChanged={bumpRefresh} />}
            />
            <Route
              path="/interviews"
              element={<InterviewsPage refreshToken={refreshToken} onDataChanged={bumpRefresh} />}
            />
            <Route
              path="/job-post"
              element={
                <JobPostPage
                  jobs={jobs}
                  refreshToken={refreshToken}
                  onJobSaved={async (job) => {
                    await refreshJobs();
                    setSelectedJobId(job.id);
                    bumpRefresh();
                  }}
                />
              }
            />
            <Route
              path="/platforms"
              element={<PlatformsPage refreshToken={refreshToken} />}
            />
            <Route
              path="/interview-assistant"
              element={<InterviewAssistantPage refreshToken={refreshToken} />}
            />
            <Route
              path="/communication"
              element={<CommunicationPage refreshToken={refreshToken} />}
            />
            <Route
              path="/analytics"
              element={<AnalyticsPage refreshToken={refreshToken} />}
            />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="*" element={<NotFoundPage isAuthenticated />} />
          </Routes>
        </main>
      </div>

      <DemoProgressModal
        open={demoModalOpen}
        running={loadingSample}
        stages={demoStages}
        summary={demoSummary}
        error={demoError}
        onRetry={() => void handleLoadSample()}
        onClose={() => setDemoModalOpen(false)}
      />
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <ToastProvider>
        <AuthProvider>
          <Routes>
            <Route path="/auth" element={<AuthPage />} />
            <Route path="/auth/callback" element={<AuthPage />} />
            <Route path="/callback" element={<AuthPage />} />
            <Route path="/*" element={<WorkspaceEntry />} />
          </Routes>
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  );
}
