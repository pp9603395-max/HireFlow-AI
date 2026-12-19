import { Check, Circle } from 'lucide-react';
import { checkPasswordStrength } from '../lib/validation';

export function PasswordStrengthMeter({ password }: { password: string }) {
  const result = checkPasswordStrength(password);
  const barColor =
    result.score <= 1
      ? '#991B1B'
      : result.score === 2
      ? '#DC2626'
      : result.score <= 4
      ? '#D97706'
      : '#065F46';

  const rules = [
    { label: 'At least 8 characters', met: result.checks.minLength },
    { label: 'One uppercase letter (A–Z)', met: result.checks.uppercase },
    { label: 'One lowercase letter (a–z)', met: result.checks.lowercase },
    { label: 'One number (0–9)', met: result.checks.number },
    { label: 'One special character (!@#$%^&*)', met: result.checks.special },
  ];

  return (
    <div className="mt-2 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex flex-1 gap-1">
          {[1, 2, 3, 4, 5].map((segment) => (
            <div
              key={segment}
              className="h-1.5 flex-1 rounded-full bg-[#E2E8F0] overflow-hidden"
            >
              <div
                className="h-full transition-all duration-200"
                style={{
                  width: result.score >= segment ? '100%' : '0%',
                  backgroundColor: barColor,
                }}
              />
            </div>
          ))}
        </div>
        {password.length > 0 && (
          <span
            className="text-[11px] font-medium shrink-0 tabular-nums"
            style={{ color: barColor }}
          >
            {result.label}
          </span>
        )}
      </div>

      <ul className="grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
        {rules.map((r) => (
          <li
            key={r.label}
            className={`flex items-center gap-1.5 ${
              r.met ? 'text-[#065F46]' : 'text-slate-500'
            }`}
          >
            {r.met ? (
              <Check className="h-3 w-3 shrink-0" aria-hidden="true" />
            ) : (
              <Circle className="h-3 w-3 shrink-0 text-slate-300" aria-hidden="true" />
            )}
            <span>{r.label}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
