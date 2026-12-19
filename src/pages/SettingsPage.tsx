import { Download, Loader2, Save, ShieldCheck } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useToast } from '../components/Toast';
import { useAuth } from '../contexts/AuthContext';
import { apiFetch } from '../lib/api';
import { supabase } from '../lib/supabase';
import {
  DEFAULT_SCORING_WEIGHTS,
  DEFAULT_SCORE_THRESHOLDS,
  type ScoringWeights,
} from '../types';

export function SettingsPage() {
  const { profile, user, refreshProfile } = useAuth();
  const { notify } = useToast();

  const [fullName, setFullName] = useState(profile?.full_name || '');
  const [companyName, setCompanyName] = useState(profile?.company_name || '');
  const [weights, setWeights] = useState<ScoringWeights>(
    profile?.default_scoring_weights
      ? { certifications: 0, ...profile.default_scoring_weights }
      : { ...DEFAULT_SCORING_WEIGHTS }
  );
  const [strongFit, setStrongFit] = useState(
    profile?.default_score_thresholds?.strongFit ?? DEFAULT_SCORE_THRESHOLDS.strongFit
  );
  const [potential, setPotential] = useState(
    profile?.default_score_thresholds?.potential ?? DEFAULT_SCORE_THRESHOLDS.potential
  );
  const [savingProfile, setSavingProfile] = useState(false);

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingPw, setSavingPw] = useState(false);
  const [exporting, setExporting] = useState(false);

  async function handleSaveProfile(e: FormEvent) {
    e.preventDefault();
    if (strongFit <= potential) {
      notify('Strong Fit threshold must be higher than Potential threshold.', 'error');
      return;
    }
    setSavingProfile(true);
    try {
      await apiFetch('/api/profile', {
        method: 'PUT',
        body: JSON.stringify({
          full_name: fullName.trim() || null,
          company_name: companyName.trim() || null,
          default_scoring_weights: weights,
          default_score_thresholds: { strongFit, potential },
        }),
      });
      await refreshProfile();
      notify('Profile and default scoring preferences saved.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save settings.', 'error');
    } finally {
      setSavingProfile(false);
    }
  }

  async function handlePasswordUpdate(e: FormEvent) {
    e.preventDefault();
    if (!supabase) {
      notify('Supabase client is not configured.', 'error');
      return;
    }
    if (newPassword.length < 10) {
      notify('Password must be at least 10 characters.', 'error');
      return;
    }
    if (newPassword !== confirmPassword) {
      notify('Passwords do not match.', 'error');
      return;
    }
    setSavingPw(true);
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) throw error;
      setNewPassword('');
      setConfirmPassword('');
      notify('Password updated successfully.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update password.', 'error');
    } finally {
      setSavingPw(false);
    }
  }

  async function handleExportJson() {
    setExporting(true);
    try {
      const payload = await apiFetch<Record<string, unknown>>('/api/export/workspace');
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `hireflow-workspace-export-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      notify('Workspace data exported as JSON.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Export failed.', 'error');
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-[#0F172A]">Settings</h1>
        <p className="text-xs text-slate-500 mt-0.5">
          Manage your recruiter profile, default 6-criterion scoring weights, password, and data exports.
        </p>
      </div>

      {/* Profile & Scoring */}
      <form onSubmit={handleSaveProfile} className="rounded-xl border border-[#E2E8F0] bg-white p-6 space-y-5">
        <h2 className="text-sm font-semibold text-[#0F172A]">Recruiter & Company Profile</h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Full Name</label>
            <input
              type="text"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full h-9 px-3 rounded-lg border border-[#E2E8F0] text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Company Name</label>
            <input
              type="text"
              value={companyName}
              onChange={(e) => setCompanyName(e.target.value)}
              className="w-full h-9 px-3 rounded-lg border border-[#E2E8F0] text-xs"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Authenticated Email</label>
          <input
            type="text"
            disabled
            value={user?.email || profile?.email || ''}
            className="w-full h-9 px-3 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-xs text-slate-500"
          />
        </div>

        <div className="pt-4 border-t border-[#F1F5F9] space-y-3">
          <h3 className="text-xs font-semibold text-[#0F172A]">Default Scoring Weights (Auto-Normalized)</h3>
          <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5">
            {(
              [
                { key: 'skills', label: 'Skills' },
                { key: 'experience', label: 'Experience' },
                { key: 'projects', label: 'Projects' },
                { key: 'education', label: 'Education' },
                { key: 'preferredSkills', label: 'Preferred' },
                { key: 'certifications', label: 'Certs' },
              ] as const
            ).map(({ key, label }) => (
              <div key={key}>
                <label className="block text-[11px] text-slate-500 mb-1">{label} (%)</label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={weights[key] ?? 0}
                  onChange={(e) =>
                    setWeights({ ...weights, [key]: Math.max(0, Number(e.target.value) || 0) })
                  }
                  className="w-full h-8 px-2 rounded-md border border-[#E2E8F0] text-xs font-mono tabular-nums"
                />
              </div>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-4 pt-2 max-w-sm">
            <div>
              <label className="block text-[11px] text-emerald-700 mb-1">Strong Fit (≥ %)</label>
              <input
                type="number"
                min={50}
                max={99}
                value={strongFit}
                onChange={(e) => setStrongFit(Number(e.target.value) || 80)}
                className="w-full h-8 px-2 rounded-md border border-[#E2E8F0] text-xs font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] text-amber-700 mb-1">Potential (≥ %)</label>
              <input
                type="number"
                min={10}
                max={90}
                value={potential}
                onChange={(e) => setPotential(Number(e.target.value) || 60)}
                className="w-full h-8 px-2 rounded-md border border-[#E2E8F0] text-xs font-mono tabular-nums"
              />
            </div>
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={savingProfile}
            className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white text-xs font-medium disabled:opacity-60"
          >
            {savingProfile ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            Save Preferences
          </button>
        </div>
      </form>

      {/* Password Update */}
      <form onSubmit={handlePasswordUpdate} className="rounded-xl border border-[#E2E8F0] bg-white p-6 space-y-4">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-[#4F46E5]" />
          <h2 className="text-sm font-semibold text-[#0F172A]">Change Password</h2>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">New Password</label>
            <input
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Minimum 10 characters"
              className="w-full h-9 px-3 rounded-lg border border-[#E2E8F0] text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Confirm New Password</label>
            <input
              type="password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="w-full h-9 px-3 rounded-lg border border-[#E2E8F0] text-xs"
            />
          </div>
        </div>
        <div className="flex justify-end">
          <button
            type="submit"
            disabled={savingPw || !newPassword}
            className="h-9 px-4 rounded-lg border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] text-xs font-medium text-slate-700 disabled:opacity-50"
          >
            {savingPw ? 'Updating...' : 'Update Password'}
          </button>
        </div>
      </form>

      {/* Data Export */}
      <div className="rounded-xl border border-[#E2E8F0] bg-white p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold text-[#0F172A]">Workspace Data Export</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Download a full JSON archive of your jobs, candidates, analyses, and recruiter notes.
          </p>
        </div>
        <button
          type="button"
          disabled={exporting}
          onClick={() => void handleExportJson()}
          className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] hover:bg-[#F1F5F9] text-xs font-medium text-slate-700 shrink-0 disabled:opacity-50"
        >
          {exporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
          Export JSON
        </button>
      </div>
    </div>
  );
}
