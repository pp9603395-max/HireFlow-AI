import { Eye, EyeOff, Loader2, ShieldCheck, X } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { apiFetch } from '../lib/api';
import { checkPasswordStrength } from '../lib/validation';
import {
  DEFAULT_SCORING_WEIGHTS,
  DEFAULT_SCORE_THRESHOLDS,
  type ScoringWeights,
  type ScoreThresholds,
} from '../types';
import { PasswordStrengthMeter } from './PasswordStrengthMeter';
import { useToast } from './Toast';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
}

export function SettingsModal({ open, onClose }: SettingsModalProps) {
  const { user, profile, refreshProfile, updatePassword } = useAuth();
  const { notify } = useToast();

  const [fullName, setFullName] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [weights, setWeights] = useState<ScoringWeights>({ ...DEFAULT_SCORING_WEIGHTS });
  const [thresholds, setThresholds] = useState<ScoreThresholds>({ ...DEFAULT_SCORE_THRESHOLDS });
  const [saving, setSaving] = useState(false);

  // Password change state
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [updatingPassword, setUpdatingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);

  // Synchronize form values whenever profile arrives asynchronously or modal opens
  useEffect(() => {
    if (!open) return;
    setFullName(profile?.full_name || '');
    setCompanyName(profile?.company_name || '');
    setWeights(profile?.default_scoring_weights || { ...DEFAULT_SCORING_WEIGHTS });
    setThresholds(profile?.default_score_thresholds || { ...DEFAULT_SCORE_THRESHOLDS });
    setNewPassword('');
    setConfirmPassword('');
    setPasswordError(null);
    setShowNewPassword(false);
  }, [open, profile]);

  if (!open) return null;

  const authenticatedEmail = user?.email || profile?.email || '';
  const weightSum =
    weights.skills + weights.experience + weights.projects + weights.education + weights.preferredSkills;

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (weightSum <= 0) {
      notify('Scoring weights must add up to more than 0%.', 'error');
      return;
    }
    if (thresholds.strongFit <= thresholds.potential) {
      notify('Strong Fit threshold must be higher than the Potential threshold.', 'error');
      return;
    }

    setSaving(true);
    try {
      await apiFetch('/api/profile', {
        method: 'PUT',
        body: JSON.stringify({
          full_name: fullName.trim() || undefined,
          company_name: companyName.trim() || null,
          default_scoring_weights: weights,
          default_score_thresholds: thresholds,
        }),
      });
      await refreshProfile();
      notify('Profile and default scoring preferences saved.', 'success');
      onClose();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save preferences.', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handlePasswordChange() {
    setPasswordError(null);
    const strength = checkPasswordStrength(newPassword);
    if (!strength.valid) {
      setPasswordError(`Password needs: ${strength.missingRequirements.join(', ')}.`);
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('New passwords do not match.');
      return;
    }

    setUpdatingPassword(true);
    try {
      await updatePassword(newPassword);
      setNewPassword('');
      setConfirmPassword('');
      notify('Password updated successfully.', 'success');
    } catch (err) {
      setPasswordError(err instanceof Error ? err.message : 'Failed to update password.');
    } finally {
      setUpdatingPassword(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
      <div className="fixed inset-0 bg-slate-900/40" onClick={onClose} />
      <form
        onSubmit={handleSave}
        className="relative z-10 w-full max-w-xl max-h-[90vh] flex flex-col bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl shadow-xl"
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#E2E8F0] shrink-0">
          <h2 className="text-lg font-semibold text-[#0F172A]">Profile, Security & Default Scoring</h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-[#F1F5F9]"
            aria-label="Close settings"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* Verified Account Identity */}
          <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3">
            <div className="flex items-center gap-2 text-xs font-medium text-slate-600">
              <ShieldCheck className="h-4 w-4 text-[#065F46]" />
              <span>Authenticated Recruiter Email</span>
            </div>
            <p className="mt-1 text-sm font-medium text-[#0F172A] break-all">
              {authenticatedEmail || 'Email unavailable from session'}
            </p>
            {user?.id && (
              <p className="mt-0.5 text-[11px] font-mono text-slate-400 break-all">
                Account ID: {user.id}
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Full name</label>
              <input
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Your full name"
                className="w-full h-9 px-3 rounded-lg border border-[#E2E8F0] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Organization</label>
              <input
                type="text"
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                placeholder="Optional"
                className="w-full h-9 px-3 rounded-lg border border-[#E2E8F0] text-sm"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-xs font-semibold text-[#0F172A]">Default Scoring Weights (%)</h3>
              <span className="text-xs font-mono tabular-nums text-slate-500">
                Total: {Math.round(weightSum)}% (auto-normalized)
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              {(
                [
                  { key: 'skills', label: 'Skills' },
                  { key: 'experience', label: 'Exp.' },
                  { key: 'projects', label: 'Projects' },
                  { key: 'education', label: 'Edu.' },
                  { key: 'preferredSkills', label: 'Pref.' },
                ] as const
              ).map(({ key, label }) => (
                <div key={key}>
                  <label className="block text-[11px] text-slate-500 mb-1">{label}</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={weights[key]}
                    onChange={(e) =>
                      setWeights({ ...weights, [key]: Math.max(0, Number(e.target.value) || 0) })
                    }
                    className="w-full h-8 px-2 rounded-md border border-[#E2E8F0] text-xs font-mono tabular-nums"
                  />
                </div>
              ))}
            </div>
          </div>

          <div>
            <h3 className="text-xs font-semibold text-[#0F172A] mb-2">
              Recommendation Thresholds (0–100)
            </h3>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Strong Fit minimum</label>
                <input
                  type="number"
                  min={50}
                  max={99}
                  value={thresholds.strongFit}
                  onChange={(e) =>
                    setThresholds({ ...thresholds, strongFit: Number(e.target.value) || 80 })
                  }
                  className="w-full h-9 px-3 rounded-lg border border-[#E2E8F0] text-sm font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Potential minimum</label>
                <input
                  type="number"
                  min={10}
                  max={90}
                  value={thresholds.potential}
                  onChange={(e) =>
                    setThresholds({ ...thresholds, potential: Number(e.target.value) || 60 })
                  }
                  className="w-full h-9 px-3 rounded-lg border border-[#E2E8F0] text-sm font-mono tabular-nums"
                />
              </div>
            </div>
            <p className="mt-2 text-xs text-slate-500">
              New jobs inherit these default weights and thresholds. Scores below Potential are labeled Skip.
            </p>
          </div>

          {/* Password Update Section */}
          <div className="pt-5 border-t border-[#E2E8F0] space-y-3">
            <h3 className="text-xs font-semibold text-[#0F172A]">Change Password</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">New password</label>
                <div className="relative">
                  <input
                    type={showNewPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Strong password"
                    className="w-full h-9 pl-3 pr-9 rounded-lg border border-[#E2E8F0] text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword((v) => !v)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                    aria-label={showNewPassword ? 'Hide password' : 'Show password'}
                  >
                    {showNewPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Confirm new password</label>
                <input
                  type={showNewPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter password"
                  className="w-full h-9 px-3 rounded-lg border border-[#E2E8F0] text-sm"
                />
              </div>
            </div>

            {newPassword.length > 0 && <PasswordStrengthMeter password={newPassword} />}

            {passwordError && (
              <p className="text-xs text-[#991B1B]">{passwordError}</p>
            )}

            <button
              type="button"
              disabled={updatingPassword || !newPassword}
              onClick={() => void handlePasswordChange()}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] hover:bg-[#F1F5F9] text-xs font-medium text-[#0F172A] disabled:opacity-50"
            >
              {updatingPassword && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Update Password
            </button>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 px-6 py-4 border-t border-[#E2E8F0] shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-4 rounded-lg border border-[#E2E8F0] text-xs font-medium text-slate-700 hover:bg-[#F1F5F9]"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white text-xs font-medium disabled:opacity-60"
          >
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Save Preferences
          </button>
        </div>
      </form>
    </div>
  );
}
