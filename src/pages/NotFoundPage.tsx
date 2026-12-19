import { ArrowLeft, Compass, Home, LogIn } from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router-dom';

interface NotFoundPageProps {
  isAuthenticated?: boolean;
}

export function NotFoundPage({ isAuthenticated = false }: NotFoundPageProps) {
  const navigate = useNavigate();
  const location = useLocation();

  const handleGoBack = () => {
    if (window.history.length > 1) {
      navigate(-1);
    } else {
      navigate(isAuthenticated ? '/dashboard' : '/', { replace: true });
    }
  };

  if (isAuthenticated) {
    return (
      <section
        aria-labelledby="not-found-heading"
        className="flex min-h-[68vh] items-center justify-center py-10"
      >
        <div className="w-full max-w-lg rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-8 sm:p-10 text-center">
          <div className="mx-auto mb-5 flex h-12 w-12 items-center justify-center rounded-xl bg-[#EEF2FF] text-[#4F46E5]">
            <Compass className="h-6 w-6" aria-hidden="true" />
          </div>

          <p className="text-6xl sm:text-7xl font-bold tracking-tight text-[#0F172A] tabular-nums">
            404
          </p>
          <h1
            id="not-found-heading"
            className="mt-3 text-xl sm:text-2xl font-semibold text-[#0F172A]"
          >
            Page Not Found
          </h1>
          <p className="mt-2.5 text-sm leading-relaxed text-slate-600">
            The page{' '}
            <span className="font-mono text-xs bg-[#F1F5F9] text-[#0F172A] px-1.5 py-0.5 rounded break-all">
              {location.pathname}
            </span>{' '}
            doesn&apos;t exist or may have been moved.
          </p>

          <div className="mt-7 flex flex-col sm:flex-row items-center justify-center gap-3">
            <Link
              to="/dashboard"
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 h-10 px-5 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white text-sm font-medium transition-colors"
            >
              <Home className="h-4 w-4" aria-hidden="true" />
              Return to Dashboard
            </Link>
            <button
              type="button"
              onClick={handleGoBack}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 h-10 px-5 rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] hover:bg-[#F8FAFC] text-[#0F172A] text-sm font-medium transition-colors"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Go Back
            </button>
          </div>
        </div>
      </section>
    );
  }

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col">
      <header className="border-b border-[#E2E8F0] bg-[#FFFFFF] px-6 h-16 flex items-center">
        <Link to="/" className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#4F46E5] text-white">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              className="h-4.5 w-4.5"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M5 12h14" />
              <path d="M5 6h9" />
              <path d="M5 18h6" />
              <circle cx="17.5" cy="17.5" r="2.5" />
            </svg>
          </div>
          <span className="text-[15px] font-semibold tracking-tight text-[#0F172A]">
            HireFlow AI
          </span>
        </Link>
      </header>

      <main className="flex-1 flex items-center justify-center px-6 py-12">
        <section
          aria-labelledby="not-found-heading"
          className="w-full max-w-lg rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-8 sm:p-10 text-center"
        >
          <div className="mx-auto mb-5 flex h-12 w-12 items-center justify-center rounded-xl bg-[#EEF2FF] text-[#4F46E5]">
            <Compass className="h-6 w-6" aria-hidden="true" />
          </div>

          <p className="text-6xl sm:text-7xl font-bold tracking-tight text-[#0F172A] tabular-nums">
            404
          </p>
          <h1
            id="not-found-heading"
            className="mt-3 text-xl sm:text-2xl font-semibold text-[#0F172A]"
          >
            Page Not Found
          </h1>
          <p className="mt-2.5 text-sm leading-relaxed text-slate-600">
            The page{' '}
            <span className="font-mono text-xs bg-[#F1F5F9] text-[#0F172A] px-1.5 py-0.5 rounded break-all">
              {location.pathname}
            </span>{' '}
            could not be found. Return to the home page or sign in to continue.
          </p>

          <div className="mt-7 flex flex-col sm:flex-row items-center justify-center gap-3">
            <Link
              to="/"
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 h-10 px-5 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white text-sm font-medium transition-colors"
            >
              <Home className="h-4 w-4" aria-hidden="true" />
              Return Home
            </Link>
            <Link
              to="/auth"
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 h-10 px-5 rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] hover:bg-[#F8FAFC] text-[#0F172A] text-sm font-medium transition-colors"
            >
              <LogIn className="h-4 w-4" aria-hidden="true" />
              Sign In
            </Link>
          </div>
        </section>
      </main>
    </div>
  );
}
