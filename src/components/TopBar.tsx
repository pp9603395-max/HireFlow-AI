import {
  AlertTriangle,
  Bell,
  Briefcase,
  Calendar,
  CheckCheck,
  FileCheck,
  Loader2,
  Menu,
  Search,
  User,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiFetch, formatRelativeDate } from '../lib/api';
import type { NotificationItem } from '../types';
import { StageBadge } from './StageBadge';

interface TopBarProps {
  onOpenMobileMenu: () => void;
  refreshToken: number;
}

interface SearchResults {
  jobs: Array<{ id: string; title: string; department: string | null; location: string | null; status: string }>;
  candidates: Array<{ id: string; name: string; email: string | null; job_id: string; job_title: string; current_stage: string }>;
}

export function TopBar({ onOpenMobileMenu, refreshToken }: TopBarProps) {
  const navigate = useNavigate();
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<SearchResults>({ jobs: [], candidates: [] });
  const inputRef = useRef<HTMLInputElement | null>(null);

  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const notifRef = useRef<HTMLDivElement | null>(null);

  const loadNotifications = useCallback(async () => {
    try {
      const data = await apiFetch<{ notifications: NotificationItem[]; unread_count: number }>(
        '/api/notifications'
      );
      setNotifications(data.notifications || []);
      setUnreadCount(data.unread_count || 0);
    } catch {
      // Non-fatal
    }
  }, []);

  useEffect(() => {
    void loadNotifications();
  }, [loadNotifications, refreshToken]);

  // Global Cmd/Ctrl+K shortcut & Escape handler
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen(true);
      } else if (e.key === 'Escape') {
        setSearchOpen(false);
        setNotifOpen(false);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (searchOpen) {
      setTimeout(() => inputRef.current?.focus(), 30);
    } else {
      setQuery('');
      setResults({ jobs: [], candidates: [] });
    }
  }, [searchOpen]);

  // Close notif popover on outside click
  useEffect(() => {
    if (!notifOpen) return;
    function onClick(e: MouseEvent) {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
      }
    }
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, [notifOpen]);

  // Debounced search
  useEffect(() => {
    if (!searchOpen) return;
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults({ jobs: [], candidates: [] });
      setSearching(false);
      return;
    }
    setSearching(true);
    const timer = setTimeout(async () => {
      try {
        const res = await apiFetch<SearchResults>(`/api/search?q=${encodeURIComponent(trimmed)}`);
        setResults(res);
      } catch {
        setResults({ jobs: [], candidates: [] });
      } finally {
        setSearching(false);
      }
    }, 220);
    return () => clearTimeout(timer);
  }, [query, searchOpen]);

  async function markAllRead() {
    await apiFetch('/api/notifications/read-all', { method: 'POST' }).catch(() => undefined);
    setNotifications((prev) => prev.map((n) => ({ ...n, is_read: true })));
    setUnreadCount(0);
  }

  async function markRead(id: string) {
    await apiFetch(`/api/notifications/${id}/read`, { method: 'PATCH' }).catch(() => undefined);
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, is_read: true } : n)));
    setUnreadCount((c) => Math.max(0, c - 1));
  }

  function notifIcon(type: NotificationItem['type']) {
    if (type === 'processing_failure') return <AlertTriangle className="h-4 w-4 text-red-600 shrink-0" />;
    if (type === 'interview_reminder') return <Calendar className="h-4 w-4 text-blue-600 shrink-0" />;
    return <FileCheck className="h-4 w-4 text-emerald-600 shrink-0" />;
  }

  return (
    <>
      <header className="sticky top-0 z-20 h-14 bg-[#FFFFFF]/95 backdrop-blur border-b border-[#E2E8F0] px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <button
            type="button"
            onClick={onOpenMobileMenu}
            className="lg:hidden p-1.5 -ml-1.5 rounded-md text-slate-600 hover:bg-[#F1F5F9]"
            aria-label="Open navigation menu"
          >
            <Menu className="h-5 w-5" />
          </button>

          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            className="w-full max-w-md flex items-center gap-2 h-9 px-3 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] hover:bg-[#F1F5F9] text-left text-xs text-slate-500 transition-colors"
          >
            <Search className="h-3.5 w-3.5 text-slate-400 shrink-0" />
            <span className="truncate flex-1">Search jobs, candidates, skills, stages...</span>
            <kbd className="hidden sm:inline-block font-mono text-[10px] text-slate-400 border border-[#CBD5E1] rounded px-1.5 py-0.5 bg-white">
              ⌘K
            </kbd>
          </button>
        </div>

        <div className="flex items-center gap-2 shrink-0" ref={notifRef}>
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setNotifOpen((v) => !v);
                if (!notifOpen) void loadNotifications();
              }}
              className="relative p-2 rounded-lg text-slate-600 hover:bg-[#F1F5F9] hover:text-[#0F172A] transition-colors"
              aria-label="Notifications"
            >
              <Bell className="h-4.5 w-4.5" />
              {unreadCount > 0 && (
                <span className="absolute top-1 right-1 min-w-[16px] h-4 px-1 rounded-full bg-[#4F46E5] text-white text-[10px] font-semibold flex items-center justify-center tabular-nums">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </button>

            {notifOpen && (
              <div className="absolute right-0 mt-2 w-[min(20rem,calc(100vw-2rem))] sm:w-96 rounded-xl border border-[#E2E8F0] bg-white shadow-lg overflow-hidden z-40">
                <div className="px-4 py-3 border-b border-[#E2E8F0] flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#0F172A]">Notifications</span>
                  <div className="flex items-center gap-3">
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={() => void markAllRead()}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-[#4F46E5] hover:underline"
                      >
                        <CheckCheck className="h-3.5 w-3.5" />
                        Mark all read
                      </button>
                    )}
                  </div>
                </div>
                <div className="max-h-80 overflow-y-auto divide-y divide-[#F1F5F9]">
                  {notifications.length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-500">
                      No notifications yet. Updates from uploads, analyses, and interviews appear here.
                    </div>
                  ) : (
                    notifications.slice(0, 12).map((n) => (
                      <button
                        key={n.id}
                        type="button"
                        onClick={() => {
                          void markRead(n.id);
                          setNotifOpen(false);
                          if (n.entity_type === 'interview') navigate('/interviews');
                          else if (n.entity_type === 'candidate') navigate('/candidates');
                          else if (n.entity_type === 'job') navigate('/jobs');
                        }}
                        className={`w-full text-left px-4 py-3 flex items-start gap-2.5 hover:bg-[#F8FAFC] transition-colors ${
                          !n.is_read ? 'bg-[#EEF2FF]/40' : ''
                        }`}
                      >
                        <div className="mt-0.5">{notifIcon(n.type)}</div>
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-medium text-[#0F172A] leading-snug">{n.title}</div>
                          <div className="text-[11px] text-slate-500 line-clamp-2 mt-0.5">{n.message}</div>
                          <div className="text-[10px] text-slate-400 mt-1 tabular-nums">
                            {formatRelativeDate(n.created_at)}
                          </div>
                        </div>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Global Search Modal */}
      {searchOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center pt-[10vh] p-4" role="dialog" aria-modal="true">
          <div className="fixed inset-0 bg-slate-900/40" onClick={() => setSearchOpen(false)} />
          <div className="relative z-10 w-full max-w-xl rounded-xl border border-[#E2E8F0] bg-white shadow-xl overflow-hidden">
            <div className="flex items-center gap-2.5 px-4 h-12 border-b border-[#E2E8F0]">
              <Search className="h-4 w-4 text-slate-400 shrink-0" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search jobs, candidates, skills, locations, stages..."
                className="flex-1 text-sm text-[#0F172A] placeholder:text-slate-400 focus:outline-none"
              />
              {searching && <Loader2 className="h-4 w-4 animate-spin text-[#4F46E5]" />}
              <button
                type="button"
                onClick={() => setSearchOpen(false)}
                className="p-1 rounded text-slate-400 hover:text-slate-700"
                aria-label="Close search"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="max-h-96 overflow-y-auto p-2 space-y-3">
              {query.trim().length < 2 ? (
                <div className="px-3 py-8 text-center text-xs text-slate-500">
                  Type at least 2 characters to search across your jobs and candidates.
                </div>
              ) : results.jobs.length === 0 && results.candidates.length === 0 && !searching ? (
                <div className="px-3 py-8 text-center text-xs text-slate-500">
                  No matching jobs or candidates found for &ldquo;{query}&rdquo;.
                </div>
              ) : (
                <>
                  {results.jobs.length > 0 && (
                    <div>
                      <div className="px-2.5 py-1 text-[11px] font-medium uppercase tracking-wider text-slate-400">
                        Jobs ({results.jobs.length})
                      </div>
                      {results.jobs.map((j) => (
                        <button
                          key={j.id}
                          type="button"
                          onClick={() => {
                            setSearchOpen(false);
                            navigate(`/screener?jobId=${j.id}`);
                          }}
                          className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg hover:bg-[#F1F5F9] text-left"
                        >
                          <Briefcase className="h-4 w-4 text-slate-400 shrink-0" />
                          <div className="min-w-0 flex-1">
                            <div className="text-sm font-medium text-[#0F172A] truncate">{j.title}</div>
                            <div className="text-xs text-slate-500 truncate">
                              {[j.department, j.location, j.status].filter(Boolean).join(' · ')}
                            </div>
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                  {results.candidates.length > 0 && (
                    <div>
                      <div className="px-2.5 py-1 text-[11px] font-medium uppercase tracking-wider text-slate-400">
                        Candidates ({results.candidates.length})
                      </div>
                      {results.candidates.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => {
                            setSearchOpen(false);
                            navigate(`/candidates?open=${c.id}`);
                          }}
                          className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg hover:bg-[#F1F5F9] text-left"
                        >
                          <User className="h-4 w-4 text-slate-400 shrink-0" />
                          <div className="min-w-0 flex-1">
                            <div className="text-sm font-medium text-[#0F172A] truncate">{c.name}</div>
                            <div className="text-xs text-slate-500 truncate">
                              {c.job_title}
                              {c.email ? ` · ${c.email}` : ''}
                            </div>
                          </div>
                          <StageBadge stage={c.current_stage} />
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
