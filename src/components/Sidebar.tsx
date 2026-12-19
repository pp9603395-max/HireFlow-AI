import {
  BarChart3,
  Briefcase,
  Calendar,
  Columns3,
  FileSearch,
  FlaskConical,
  GitCompare,
  Globe,
  LayoutDashboard,
  Loader2,
  LogOut,
  Mail,
  Menu,
  MessageSquareCode,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';

interface SidebarProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onOpenMobile: () => void;
  onLoadSample: () => Promise<void>;
  loadingSample: boolean;
}

const navGroups = [
  {
    label: 'Workspace',
    items: [
      { to: '/', label: 'Overview', icon: LayoutDashboard, end: true },
      { to: '/jobs', label: 'Jobs', icon: Briefcase },
      { to: '/screener', label: 'Resume Screener', icon: FileSearch },
      { to: '/candidates', label: 'Candidates', icon: Users },
      { to: '/comparison', label: 'Comparison', icon: GitCompare },
      { to: '/shortlist', label: 'Shortlist & Pipeline', icon: Columns3 },
      { to: '/interviews', label: 'Interviews', icon: Calendar },
    ],
  },
  {
    label: 'AI Studio',
    items: [
      { to: '/job-post', label: 'JD & Posting Studio', icon: Sparkles },
      { to: '/platforms', label: 'Platforms', icon: Globe },
      { to: '/interview-assistant', label: 'Interview Assistant', icon: MessageSquareCode },
      { to: '/communication', label: 'Communication', icon: Mail },
    ],
  },
  {
    label: 'Insights',
    items: [
      { to: '/analytics', label: 'Analytics', icon: BarChart3 },
      { to: '/settings', label: 'Settings', icon: Settings },
    ],
  },
];

export function Sidebar({
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onCloseMobile,
  onOpenMobile,
  onLoadSample,
  loadingSample,
}: SidebarProps) {
  const { profile, user, signOut } = useAuth();
  const location = useLocation();
  const [signingOut, setSigningOut] = useState(false);

  const authenticatedEmail = user?.email || profile?.email || '';
  const displayName =
    profile?.full_name?.trim() ||
    (user?.user_metadata?.full_name as string | undefined)?.trim() ||
    (user?.user_metadata?.name as string | undefined)?.trim() ||
    (authenticatedEmail ? authenticatedEmail.split('@')[0] : 'Recruiter');

  const initials = displayName
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('');

  async function handleSignOut() {
    setSigningOut(true);
    try {
      await signOut();
    } finally {
      setSigningOut(false);
    }
  }

  const renderSidebarBody = (isCollapsedView: boolean) => (
    <div className="flex h-full flex-col bg-[#FFFFFF] border-r border-[#E2E8F0]">
      {/* Brand header */}
      <div
        className={`flex items-center h-16 border-b border-[#E2E8F0] shrink-0 ${
          isCollapsedView ? 'justify-center px-2' : 'justify-between px-4'
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#4F46E5] text-white shrink-0">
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
          {!isCollapsedView && (
            <span className="text-[15px] font-semibold tracking-tight text-[#0F172A] whitespace-nowrap truncate">
              HireFlow AI
            </span>
          )}
        </div>

        {/* Desktop collapse button */}
        {!isCollapsedView && (
          <button
            type="button"
            onClick={onToggleCollapse}
            className="hidden lg:inline-flex p-1.5 rounded-md text-slate-400 hover:text-[#0F172A] hover:bg-[#F1F5F9]"
            aria-label="Collapse sidebar"
            title="Collapse sidebar"
          >
            <PanelLeftClose className="h-4 w-4" />
          </button>
        )}

        {/* Mobile close button */}
        <button
          type="button"
          onClick={onCloseMobile}
          className="lg:hidden p-1.5 rounded-md text-slate-500 hover:bg-[#F1F5F9]"
          aria-label="Close navigation menu"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Expand button when collapsed */}
      {isCollapsedView && (
        <div className="hidden lg:flex justify-center pt-2.5">
          <button
            type="button"
            onClick={onToggleCollapse}
            className="p-1.5 rounded-md text-slate-400 hover:text-[#0F172A] hover:bg-[#F1F5F9]"
            aria-label="Expand sidebar"
            title="Expand sidebar"
          >
            <PanelLeftOpen className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Navigation groups */}
      <nav className="flex-1 px-2.5 py-3 space-y-4 overflow-y-auto" aria-label="Main navigation">
        {navGroups.map((group) => (
          <div key={group.label} className="space-y-0.5">
            {!isCollapsedView && (
              <div className="px-2.5 pb-1 text-[11px] font-medium uppercase tracking-wider text-slate-400">
                {group.label}
              </div>
            )}
            {group.items.map(({ to, label, icon: Icon, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                title={isCollapsedView ? label : undefined}
                onClick={onCloseMobile}
                className={({ isActive }) => {
                  const active =
                    isActive || (to === '/' && location.pathname === '/dashboard');
                  return `flex items-center rounded-lg text-[13px] font-medium transition-colors whitespace-nowrap ${
                    isCollapsedView ? 'justify-center p-2.5' : 'gap-2.5 px-2.5 py-2'
                  } ${
                    active
                      ? 'bg-[#EEF2FF] text-[#4F46E5]'
                      : 'text-slate-600 hover:bg-[#F1F5F9] hover:text-[#0F172A]'
                  }`;
                }}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                {!isCollapsedView && <span className="truncate">{label}</span>}
              </NavLink>
            ))}
          </div>
        ))}

        {/* Demo data trigger */}
        <div className="pt-3 border-t border-[#E2E8F0]">
          <button
            type="button"
            disabled={loadingSample}
            title={isCollapsedView ? 'Load Sample Resumes' : undefined}
            onClick={() => {
              onCloseMobile();
              void onLoadSample();
            }}
            className={`w-full flex items-center rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-slate-700 hover:bg-[#EEF2FF] hover:border-[#C7D2FE] hover:text-[#4F46E5] text-xs font-medium transition-colors disabled:opacity-60 ${
              isCollapsedView ? 'justify-center p-2.5' : 'gap-2 px-2.5 py-2'
            }`}
          >
            {loadingSample ? (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#4F46E5]" />
            ) : (
              <FlaskConical className="h-4 w-4 shrink-0 text-[#4F46E5]" />
            )}
            {!isCollapsedView && (
              <span className="truncate">{loadingSample ? 'Running Demo...' : 'Load Sample Resumes'}</span>
            )}
          </button>
        </div>
      </nav>

      {/* Bottom Profile footer */}
      <div className="border-t border-[#E2E8F0] p-2.5 shrink-0">
        {isCollapsedView ? (
          <div className="flex flex-col items-center gap-2">
            <div
              className="h-8 w-8 rounded-full bg-[#EEF2FF] text-[#4F46E5] flex items-center justify-center text-xs font-semibold"
              title={`${displayName} (${authenticatedEmail})`}
            >
              {initials || 'R'}
            </div>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              disabled={signingOut}
              className="p-1.5 rounded-md text-slate-400 hover:text-[#991B1B] hover:bg-[#FEF2F2]"
              title="Sign out"
              aria-label="Sign out"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        ) : (
          <div className="px-2.5 py-2 rounded-lg bg-[#F8FAFC] border border-[#F1F5F9]">
            <div className="flex items-center gap-2.5">
              <div className="h-8 w-8 rounded-full bg-[#EEF2FF] text-[#4F46E5] flex items-center justify-center text-xs font-semibold shrink-0">
                {initials || 'R'}
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-[#0F172A] truncate leading-tight">
                  {displayName}
                </div>
                <div className="text-[11px] text-slate-500 truncate" title={authenticatedEmail}>
                  {profile?.company_name || authenticatedEmail}
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleSignOut()}
                disabled={signingOut}
                className="p-1.5 rounded-md text-slate-400 hover:text-[#991B1B] hover:bg-[#FEF2F2] transition-colors shrink-0"
                title="Sign out"
                aria-label="Sign out"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <>
      {/* Mobile Menu Trigger (consumed by TopBar on mobile too, safe fallback button) */}
      <button
        type="button"
        onClick={onOpenMobile}
        className="hidden"
        aria-hidden="true"
        tabIndex={-1}
      >
        <Menu className="h-5 w-5" />
      </button>

      {/* Desktop Fixed Sidebar */}
      <aside
        className={`hidden lg:fixed lg:inset-y-0 lg:left-0 lg:z-30 lg:block transition-[width] duration-200 ${
          collapsed ? 'lg:w-[68px]' : 'lg:w-60'
        }`}
      >
        {renderSidebarBody(collapsed)}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative w-64 max-w-[85vw] h-full shadow-lg">
            {renderSidebarBody(false)}
          </aside>
        </div>
      )}
    </>
  );
}
