import crypto from 'crypto';
import mammoth from 'mammoth';
import { PDFParse } from 'pdf-parse';

export const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB
export const ALLOWED_EXTENSIONS = ['.pdf', '.docx'];
export const ALLOWED_MIME_TYPES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/octet-stream', // fallback used by some browsers on drag-and-drop
];

export interface ParsedResumeResult {
  text: string;
  normalizedMimeType: string;
  fileHash: string;
  pageCount: number | null;
  confidence: 'high' | 'medium' | 'low';
  warnings: string[];
}

export function computeFileHash(buffer: Buffer): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function getExtension(fileName: string): string {
  const idx = fileName.lastIndexOf('.');
  return idx >= 0 ? fileName.slice(idx).toLowerCase() : '';
}

function isPdfMagicBytes(buffer: Buffer): boolean {
  return buffer.length >= 4 && buffer.subarray(0, 4).toString('ascii') === '%PDF';
}

function isDocxMagicBytes(buffer: Buffer): boolean {
  // DOCX is a ZIP archive starting with PK\x03\x04
  return (
    buffer.length >= 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    buffer[2] === 0x03 &&
    buffer[3] === 0x04
  );
}

function computeParsingDiagnostics(
  text: string,
  pageCount: number | null
): { confidence: 'high' | 'medium' | 'low'; warnings: string[] } {
  const warnings: string[] = [];
  let confidence: 'high' | 'medium' | 'low' = 'high';

  if (text.length < 220) {
    confidence = 'low';
    warnings.push('Very little readable text was extracted. Verify the resume is not partially image-based.');
  } else if (pageCount && pageCount > 1 && text.length / pageCount < 280) {
    confidence = 'medium';
    warnings.push('Low text density per page detected; some pages may contain scanned images or graphics.');
  }

  if (text.length >= 60000) {
    warnings.push('Resume text exceeded 60,000 characters and was truncated for analysis.');
  }

  if (!/@/.test(text)) {
    warnings.push('No email address pattern detected in extracted text.');
  }

  const weirdChars = (text.match(/[\uFFFD]/g) || []).length;
  if (weirdChars > 5) {
    confidence = confidence === 'low' ? 'low' : 'medium';
    warnings.push('Encoding artifacts were detected in extracted text; review extracted fields carefully.');
  }

  return { confidence, warnings };
}

export function validateResumeFile(
  fileName: string,
  mimeType: string,
  buffer: Buffer
): { valid: true; kind: 'pdf' | 'docx'; normalizedMimeType: string } | { valid: false; error: string } {
  if (!buffer || buffer.length === 0) {
    return { valid: false, error: 'The uploaded file is empty.' };
  }

  if (buffer.length > MAX_FILE_SIZE_BYTES) {
    return { valid: false, error: 'File exceeds the maximum allowed size of 10 MB.' };
  }

  const ext = getExtension(fileName);
  if (!ALLOWED_EXTENSIONS.includes(ext)) {
    return {
      valid: false,
      error: `Unsupported file format "${ext || 'unknown'}". Only PDF and DOCX files are accepted.`,
    };
  }

  if (mimeType && !ALLOWED_MIME_TYPES.includes(mimeType.toLowerCase())) {
    return {
      valid: false,
      error: `Unsupported MIME type "${mimeType}". Upload a valid PDF or DOCX resume.`,
    };
  }

  if (ext === '.pdf') {
    if (!isPdfMagicBytes(buffer)) {
      return { valid: false, error: 'File does not appear to be a valid PDF document (invalid file header).' };
    }
    return { valid: true, kind: 'pdf', normalizedMimeType: 'application/pdf' };
  }

  if (!isDocxMagicBytes(buffer)) {
    return { valid: false, error: 'File does not appear to be a valid DOCX document (invalid ZIP archive header).' };
  }
  return {
    valid: true,
    kind: 'docx',
    normalizedMimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  };
}

export async function parseResumeBuffer(
  fileName: string,
  mimeType: string,
  buffer: Buffer
): Promise<ParsedResumeResult> {
  const validation = validateResumeFile(fileName, mimeType, buffer);
  if (!validation.valid) {
    throw new Error(validation.error);
  }

  const fileHash = computeFileHash(buffer);

  if (validation.kind === 'pdf') {
    let parser: PDFParse | null = null;
    try {
      parser = new PDFParse({ data: new Uint8Array(buffer) });
      const result = await parser.getText();
      const cleaned = (result.text || '').replace(/\u0000/g, '').trim();

      if (!cleaned || cleaned.length < 30) {
        throw new Error(
          'This PDF contains no readable text (it may be a scanned image or empty). Upload a text-based PDF or DOCX file.'
        );
      }

      const pageCount = result.total ?? null;
      const sliced = cleaned.slice(0, 60000);
      const { confidence, warnings } = computeParsingDiagnostics(sliced, pageCount);

      return {
        text: sliced,
        normalizedMimeType: validation.normalizedMimeType,
        fileHash,
        pageCount,
        confidence,
        warnings,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/password/i.test(msg)) {
        throw new Error('This PDF is password-protected. Please upload an unlocked copy.');
      }
      if (/corrupt|invalid|format|no readable text/i.test(msg)) {
        throw new Error(msg.includes('no readable text') ? msg : 'This PDF appears corrupted or unreadable.');
      }
      throw new Error(`Failed to read PDF: ${msg}`);
    } finally {
      if (parser) {
        await parser.destroy().catch(() => undefined);
      }
    }
  }

  // DOCX parsing with mammoth
  try {
    const result = await mammoth.extractRawText({ buffer });
    const cleaned = (result.value || '').replace(/\u0000/g, '').trim();

    if (!cleaned || cleaned.length < 30) {
      throw new Error('This DOCX document appears empty or contains no extractable text.');
    }

    const sliced = cleaned.slice(0, 60000);
    const { confidence, warnings } = computeParsingDiagnostics(sliced, null);

    return {
      text: sliced,
      normalizedMimeType: validation.normalizedMimeType,
      fileHash,
      pageCount: null,
      confidence,
      warnings,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/encrypted|password/i.test(msg)) {
      throw new Error('This DOCX file is password-protected. Please upload an unlocked copy.');
    }
    if (/empty|no extractable text/i.test(msg)) {
      throw new Error(msg);
    }
    throw new Error('Failed to parse DOCX file. Ensure the document is a valid Word (.docx) file.');
  }
}
