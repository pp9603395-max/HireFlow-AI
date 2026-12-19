export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

const EMAIL_REGEX =
  /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;

export function validateEmail(raw: string): {
  valid: boolean;
  normalized: string;
  error?: string;
} {
  const normalized = normalizeEmail(raw);
  if (!normalized) {
    return { valid: false, normalized, error: 'Email address is required.' };
  }
  if (normalized.length > 254 || /\s/.test(normalized) || !EMAIL_REGEX.test(normalized)) {
    return { valid: false, normalized, error: 'Enter a valid email address (e.g., name@company.com).' };
  }
  const [, domain] = normalized.split('@');
  if (!domain || !domain.includes('.') || domain.endsWith('.')) {
    return { valid: false, normalized, error: 'Enter a valid email domain (e.g., company.com).' };
  }
  return { valid: true, normalized };
}

export interface PasswordStrengthResult {
  valid: boolean;
  score: number; // 0 to 5
  label: 'Very Weak' | 'Weak' | 'Fair' | 'Strong' | 'Very Strong';
  checks: {
    minLength: boolean;
    uppercase: boolean;
    lowercase: boolean;
    number: boolean;
    special: boolean;
  };
  missingRequirements: string[];
}

export function checkPasswordStrength(password: string): PasswordStrengthResult {
  const checks = {
    minLength: password.length >= 8,
    uppercase: /[A-Z]/.test(password),
    lowercase: /[a-z]/.test(password),
    number: /[0-9]/.test(password),
    special: /[^A-Za-z0-9]/.test(password),
  };

  const missingRequirements: string[] = [];
  if (!checks.minLength) missingRequirements.push('At least 8 characters');
  if (!checks.uppercase) missingRequirements.push('One uppercase letter (A–Z)');
  if (!checks.lowercase) missingRequirements.push('One lowercase letter (a–z)');
  if (!checks.number) missingRequirements.push('One number (0–9)');
  if (!checks.special) missingRequirements.push('One special character (!@#$%^&*)');

  const passedCount = Object.values(checks).filter(Boolean).length;
  const score = password.length === 0 ? 0 : passedCount;

  let label: PasswordStrengthResult['label'] = 'Very Weak';
  if (score <= 1) label = 'Very Weak';
  else if (score === 2) label = 'Weak';
  else if (score === 3 || score === 4) label = 'Fair';
  else if (score === 5 && password.length >= 12) label = 'Very Strong';
  else label = 'Strong';

  return {
    valid: missingRequirements.length === 0,
    score,
    label,
    checks,
    missingRequirements,
  };
}

export const CLIENT_MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024;
export const CLIENT_MAX_BATCH_FILES = 20;

export async function validateResumeFileClient(file: File): Promise<{
  valid: boolean;
  error?: string;
}> {
  if (file.size === 0) {
    return { valid: false, error: 'File is empty.' };
  }
  if (file.size > CLIENT_MAX_FILE_SIZE_BYTES) {
    return { valid: false, error: 'Exceeds 10 MB per-file limit.' };
  }
  const lower = file.name.toLowerCase();
  const isPdf = lower.endsWith('.pdf');
  const isDocx = lower.endsWith('.docx');
  if (!isPdf && !isDocx) {
    return { valid: false, error: 'Unsupported format. Only .pdf and .docx files are allowed.' };
  }

  const allowedMimes = [
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/octet-stream',
    '',
  ];
  if (!allowedMimes.includes((file.type || '').toLowerCase())) {
    return { valid: false, error: `Unsupported MIME type (${file.type}).` };
  }

  // Client-side magic byte header check
  try {
    const header = new Uint8Array(await file.slice(0, 4).arrayBuffer());
    if (isPdf) {
      const ok =
        header.length >= 4 &&
        header[0] === 0x25 && // %
        header[1] === 0x50 && // P
        header[2] === 0x44 && // D
        header[3] === 0x46; // F
      if (!ok) {
        return { valid: false, error: 'Invalid PDF header bytes.' };
      }
    } else if (isDocx) {
      const ok =
        header.length >= 4 &&
        header[0] === 0x50 && // P
        header[1] === 0x4b && // K
        header[2] === 0x03 &&
        header[3] === 0x04;
      if (!ok) {
        return { valid: false, error: 'Invalid DOCX header bytes (must be a valid .docx archive).' };
      }
    }
  } catch {
    return { valid: false, error: 'Could not read file header for validation.' };
  }

  return { valid: true };
}
