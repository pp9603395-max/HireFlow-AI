import cors from 'cors';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import fs from 'fs';
import multer from 'multer';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { z } from 'zod';
import {
  MAX_FILE_SIZE_BYTES,
  computeFileHash,
  parseResumeBuffer,
  validateResumeFile,
} from './server/documentParser.js';
import {
  analyzeCandidateAgainstJob,
  extractResumeData,
  generateEmailDraft,
  generateInterviewQuestions,
  generateJobPosting,
  recommendPlatforms,
} from './server/gemini.js';
import { SAMPLE_JOB_DATA, buildSampleResumeFiles } from './server/sampleData.js';
import {
  computeCandidateScores,
  normalizeThresholds,
  normalizeWeights,
  type StructuredEvidenceInput,
} from './server/scoring.js';
import {
  RESUME_BUCKET,
  getSupabaseAdmin,
  getSupabaseConfig,
  requireAuth,
  sanitizeStorageFileName,
  type AuthenticatedRequest,
} from './server/supabase.js';
import { registerEnterpriseRoutes } from './server/enterpriseRoutes.js';
import { registerGmailRoutes } from './server/gmailRoutes.js';
import { logAuditEvent } from './server/audit.js';
import {
  RECRUITMENT_STAGES,
  normalizeStage,
  type Candidate,
  type CandidateAnalysis,
  type EmailDraftType,
  type EmailTone,
  type Job,
  type RecruitmentPlatform,
  type RecruitmentStage,
} from './src/types/index.js';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);


const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const app = express();
app.set('trust proxy', 1);

// Basic security headers (no X-Frame-Options so iframe preview works cleanly)
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

const allowedOrigins = new Set<string>();
if (process.env.APP_URL) {
  allowedOrigins.add(process.env.APP_URL.replace(/\/$/, ''));
}
if (!IS_PROD) {
  allowedOrigins.add('http://localhost:3000');
  allowedOrigins.add('http://127.0.0.1:3000');
}

app.use(
  cors({
    origin(origin, callback) {
      // Allow same-origin requests (no Origin header) or configured APP_URL
      if (!origin || allowedOrigins.has(origin.replace(/\/$/, ''))) {
        callback(null, true);
        return;
      }
      callback(null, false);
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    credentials: true,
  })
);

app.use(express.json({ limit: '2mb' }));

const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many requests. Please slow down and try again shortly.' },
});

const aiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'AI rate limit reached. Please wait a minute and retry.' },
});

app.use('/api', apiLimiter);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_FILE_SIZE_BYTES,
    files: 20,
  },
});

// ============================================================
// VALIDATION SCHEMAS
// ============================================================

const scoringWeightsSchema = z.object({
  skills: z.number().min(0).max(100),
  experience: z.number().min(0).max(100),
  projects: z.number().min(0).max(100),
  education: z.number().min(0).max(100),
  preferredSkills: z.number().min(0).max(100),
  certifications: z.number().min(0).max(100).optional(),
});

const scoreThresholdsSchema = z.object({
  strongFit: z.number().min(50).max(99),
  potential: z.number().min(10).max(90),
});

const jobSchema = z.object({
  title: z.string().trim().min(2).max(180),
  company_name: z.string().trim().max(160).nullable().optional(),
  department: z.string().trim().max(120).nullable().optional(),
  location: z.string().trim().max(140).nullable().optional(),
  employment_type: z.string().trim().max(80).nullable().optional(),
  experience_min: z.number().int().min(0).max(40).optional().default(0),
  experience_max: z.number().int().min(0).max(50).nullable().optional(),
  description: z.string().trim().min(10).max(15000),
  responsibilities: z.array(z.string().trim().min(1)).optional().default([]),
  required_skills: z.array(z.string().trim().min(1)).optional().default([]),
  preferred_skills: z.array(z.string().trim().min(1)).optional().default([]),
  qualifications: z.array(z.string().trim().min(1)).optional().default([]),
  salary_info: z.string().trim().max(200).nullable().optional(),
  benefits: z.string().trim().max(2000).nullable().optional(),
  hiring_instructions: z.string().trim().max(4000).nullable().optional(),
  scoring_weights: scoringWeightsSchema.optional(),
  score_thresholds: scoreThresholdsSchema.optional(),
  status: z.enum(['draft', 'open', 'paused', 'closed']).optional().default('open'),
  is_sample: z.boolean().optional().default(false),
});

const stageEnum = z.enum([
  'Uploaded',
  'Analyzed',
  'Shortlisted',
  'Interview',
  'Interview Scheduled',
  'Interview Completed',
  'Selected',
  'Declined',
  'Rejected',
]);
const uuidSchema = z.string().uuid();

// ============================================================
// HELPERS
// ============================================================

async function processSingleUploadedFile(params: {
  recruiterId: string;
  jobId: string;
  batchId: string | null;
  fileName: string;
  mimeType: string;
  buffer: Buffer;
  isSample?: boolean;
}): Promise<{
  ok: boolean;
  duplicate?: boolean;
  candidate?: Candidate;
  error?: string;
  fileName: string;
}> {
  const { recruiterId, jobId, batchId, fileName, mimeType, buffer, isSample = false } = params;
  const supabase = getSupabaseAdmin();

  const validation = validateResumeFile(fileName, mimeType, buffer);
  if (!validation.valid) {
    return { ok: false, fileName, error: validation.error };
  }

  const fileHash = computeFileHash(buffer);

  // Duplicate detection scoped to this recruiter & job
  const { data: existing } = await supabase
    .from('candidates')
    .select('id, name, file_name')
    .eq('recruiter_id', recruiterId)
    .eq('job_id', jobId)
    .eq('file_hash', fileHash)
    .maybeSingle();

  if (existing) {
    return {
      ok: false,
      duplicate: true,
      fileName,
      error: `Duplicate file detected (already uploaded as "${existing.file_name}").`,
    };
  }

  // Upload original file to PRIVATE Supabase Storage bucket under {recruiterId}/{jobId}/...
  const safeName = sanitizeStorageFileName(fileName);
  const storagePath = `${recruiterId}/${jobId}/${Date.now()}_${Math.random().toString(36).slice(2, 8)}_${safeName}`;

  const { error: uploadError } = await supabase.storage
    .from(RESUME_BUCKET)
    .upload(storagePath, buffer, {
      contentType: validation.normalizedMimeType,
      upsert: false,
    });

  if (uploadError) {
    return {
      ok: false,
      fileName,
      error: `Storage upload failed: ${uploadError.message}. Verify the private "resumes" bucket exists in Supabase Storage.`,
    };
  }

  // Parse document text (PDF / DOCX)
  let rawText: string | null = null;
  let processingStatus: 'extracted' | 'failed' = 'extracted';
  let errorMessage: string | null = null;

  try {
    const parsed = await parseResumeBuffer(fileName, validation.normalizedMimeType, buffer);
    rawText = parsed.text;
  } catch (err) {
    processingStatus = 'failed';
    errorMessage = err instanceof Error ? err.message : 'Unable to extract readable text from file.';
  }

  const fallbackName = fileName
    .replace(/\.(pdf|docx)$/i, '')
    .replace(/^sample_/i, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();

  const { data: candidate, error: insertError } = await supabase
    .from('candidates')
    .insert({
      recruiter_id: recruiterId,
      job_id: jobId,
      batch_id: batchId,
      name: fallbackName || 'Unnamed Candidate',
      file_name: fileName,
      file_size: buffer.length,
      mime_type: validation.normalizedMimeType,
      file_hash: fileHash,
      resume_storage_path: storagePath,
      raw_text: rawText,
      processing_status: processingStatus,
      error_message: errorMessage,
      current_stage: 'Uploaded',
      is_sample: isSample,
    })
    .select('*')
    .single();

  if (insertError || !candidate) {
    // Cleanup orphaned storage object on DB failure and log any cleanup failure
    const { error: cleanupErr } = await supabase.storage.from(RESUME_BUCKET).remove([storagePath]);
    if (cleanupErr) {
      console.error('Failed to remove orphaned resume from storage:', cleanupErr.message);
    }
    return {
      ok: false,
      fileName,
      error: insertError?.message || 'Failed to save candidate record.',
    };
  }

  // Record initial status history entry
  await supabase.from('candidate_status_history').insert({
    candidate_id: candidate.id,
    recruiter_id: recruiterId,
    previous_status: null,
    new_status: 'Uploaded',
    notes: isSample ? 'Loaded via sample resumes workflow' : `Uploaded file: ${fileName}`,
  });

  if (processingStatus === 'failed') {
    return {
      ok: false,
      fileName,
      candidate: candidate as Candidate,
      error: errorMessage || 'Extraction failed.',
    };
  }

  return { ok: true, fileName, candidate: candidate as Candidate };
}

async function runAnalysisForCandidate(recruiterId: string, candidateId: string): Promise<{
  candidate: Candidate;
  analysis: CandidateAnalysis;
}> {
  const supabase = getSupabaseAdmin();

  const { data: candidateRow, error: candErr } = await supabase
    .from('candidates')
    .select('*')
    .eq('id', candidateId)
    .eq('recruiter_id', recruiterId)
    .single();

  if (candErr || !candidateRow) {
    throw new Error('Candidate not found.');
  }

  const { data: jobRow, error: jobErr } = await supabase
    .from('jobs')
    .select('*')
    .eq('id', candidateRow.job_id)
    .eq('recruiter_id', recruiterId)
    .single();

  if (jobErr || !jobRow) {
    throw new Error('Associated job opening not found.');
  }

  const job = jobRow as Job;
  let resumeText: string | null = candidateRow.raw_text;

  // Retry extraction from private Storage if raw_text is absent
  if (!resumeText && candidateRow.resume_storage_path) {
    const { data: blob, error: dlErr } = await supabase.storage
      .from(RESUME_BUCKET)
      .download(candidateRow.resume_storage_path);
    if (dlErr || !blob) {
      throw new Error('Original resume could not be retrieved from storage.');
    }
    const buf = Buffer.from(await blob.arrayBuffer());
    const parsed = await parseResumeBuffer(
      candidateRow.file_name,
      candidateRow.mime_type || 'application/pdf',
      buf
    );
    resumeText = parsed.text;
    await supabase
      .from('candidates')
      .update({ raw_text: resumeText, error_message: null })
      .eq('id', candidateId);
  }

  if (!resumeText || resumeText.trim().length < 20) {
    await supabase
      .from('candidates')
      .update({
        processing_status: 'failed',
        error_message: 'Resume contains insufficient readable text for analysis.',
      })
      .eq('id', candidateId);
    throw new Error('Resume contains insufficient readable text for analysis.');
  }

  await supabase
    .from('candidates')
    .update({ processing_status: 'analyzing', error_message: null })
    .eq('id', candidateId);

  try {
    // Step 1: Extract structured candidate fields via Gemini (never inventing missing info)
    const extractedData =
      candidateRow.extracted_data || (await extractResumeData(resumeText, candidateRow.file_name));

    if (!candidateRow.extracted_data) {
      await supabase
        .from('candidates')
        .update({
          name: extractedData.name?.trim() || candidateRow.name,
          email: extractedData.email || candidateRow.email,
          phone: extractedData.phone || candidateRow.phone,
          extracted_data: extractedData,
        })
        .eq('id', candidateId);
    }

    // Step 2: Analyze candidate evidence against the selected job description
    const evidenceInput = await analyzeCandidateAgainstJob(resumeText, extractedData, job);

    // Step 3: Compute deterministic weighted scores (never using arbitrary AI numbers)
    const scored = computeCandidateScores(evidenceInput, {
      required_skills: job.required_skills || [],
      preferred_skills: job.preferred_skills || [],
      experience_min: job.experience_min || 0,
      experience_max: job.experience_max ?? null,
      qualifications: job.qualifications || [],
      scoring_weights: job.scoring_weights,
      score_thresholds: job.score_thresholds,
    });

    const { data: analysisRow, error: analysisErr } = await supabase
      .from('candidate_analyses')
      .insert({
        candidate_id: candidateId,
        job_id: job.id,
        recruiter_id: recruiterId,
        overall_score: scored.overall_score,
        skill_score: scored.skill_score,
        experience_score: scored.experience_score,
        project_score: scored.project_score,
        education_score: scored.education_score,
        preferred_skill_score: scored.preferred_skill_score,
        matched_skills: evidenceInput.matched_skills.map((s) => ({ ...s, status: 'matched' })),
        partial_matches: evidenceInput.partial_matches.map((s) => ({ ...s, status: 'partial' })),
        missing_skills: evidenceInput.missing_skills.map((s) => ({ ...s, status: 'missing' })),
        matched_preferred_skills: evidenceInput.matched_preferred_skills.map((s) => ({
          ...s,
          status: 'matched',
        })),
        strengths: evidenceInput.strengths,
        gaps: evidenceInput.gaps,
        evidence: scored.evidence,
        recommendation: scored.recommendation,
        confidence_notes: evidenceInput.verification_warnings,
        scoring_weights: scored.normalized_weights,
        analysis_version: scored.analysis_version,
      })
      .select('*')
      .single();

    if (analysisErr || !analysisRow) {
      throw new Error(analysisErr?.message || 'Failed to persist candidate analysis.');
    }

    const nextStage: RecruitmentStage =
      candidateRow.current_stage === 'Uploaded' ? 'Analyzed' : candidateRow.current_stage;

    const { data: updatedCandidate, error: updErr } = await supabase
      .from('candidates')
      .update({
        name: extractedData.name?.trim() || candidateRow.name,
        email: extractedData.email || candidateRow.email,
        phone: extractedData.phone || candidateRow.phone,
        extracted_data: extractedData,
        processing_status: 'analyzed',
        error_message: null,
        current_stage: nextStage,
      })
      .eq('id', candidateId)
      .select('*')
      .single();

    if (updErr || !updatedCandidate) {
      throw new Error(updErr?.message || 'Failed to update candidate record.');
    }

    if (candidateRow.current_stage === 'Uploaded') {
      await supabase.from('candidate_status_history').insert({
        candidate_id: candidateId,
        recruiter_id: recruiterId,
        previous_status: 'Uploaded',
        new_status: 'Analyzed',
        notes: `Scored ${Math.round(scored.overall_score)}% (${scored.recommendation}) via v${scored.analysis_version}`,
      });
    }

    return {
      candidate: {
        ...(updatedCandidate as Candidate),
        latest_analysis: analysisRow as CandidateAnalysis,
      },
      analysis: analysisRow as CandidateAnalysis,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'AI analysis failed.';
    await supabase
      .from('candidates')
      .update({ processing_status: 'failed', error_message: message })
      .eq('id', candidateId);
    throw err;
  }
}

async function hydrateCandidatesWithLatestAnalysis(
  recruiterId: string,
  candidates: Candidate[]
): Promise<Candidate[]> {
  if (candidates.length === 0) return [];
  const supabase = getSupabaseAdmin();
  const ids = candidates.map((c) => c.id);
  const jobIds = Array.from(new Set(candidates.map((c) => c.job_id)));

  const [{ data: analyses }, { data: jobs }, { data: notes }] = await Promise.all([
    supabase
      .from('candidate_analyses')
      .select('*')
      .eq('recruiter_id', recruiterId)
      .in('candidate_id', ids)
      .order('created_at', { ascending: false }),
    supabase
      .from('jobs')
      .select('id, title')
      .eq('recruiter_id', recruiterId)
      .in('id', jobIds),
    supabase
      .from('recruiter_notes')
      .select('*')
      .eq('recruiter_id', recruiterId)
      .in('candidate_id', ids)
      .order('created_at', { ascending: false }),
  ]);

  const latestByCandidate = new Map<string, CandidateAnalysis>();
  for (const row of analyses || []) {
    if (!latestByCandidate.has(row.candidate_id)) {
      latestByCandidate.set(row.candidate_id, {
        ...row,
        overall_score: Number(row.overall_score),
        skill_score: Number(row.skill_score),
        experience_score: Number(row.experience_score),
        project_score: Number(row.project_score),
        education_score: Number(row.education_score),
        preferred_skill_score: Number(row.preferred_skill_score),
      } as CandidateAnalysis);
    }
  }

  const latestNoteByCandidate = new Map<string, { id: string; candidate_id: string; recruiter_id: string; note: string; created_at: string }>();
  for (const n of notes || []) {
    if (!latestNoteByCandidate.has(n.candidate_id)) {
      latestNoteByCandidate.set(n.candidate_id, n);
    }
  }

  const jobTitles = new Map<string, string>();
  for (const j of jobs || []) {
    jobTitles.set(j.id, j.title);
  }

  return candidates.map((c) => {
    const { raw_text: _omit, ...safeCandidate } = c as Candidate & { raw_text?: string };
    void _omit;
    return {
      ...safeCandidate,
      latest_analysis: latestByCandidate.get(c.id) || null,
      latest_note: latestNoteByCandidate.get(c.id) || null,
      job_title: jobTitles.get(c.job_id) || null,
    };
  });
}

// ============================================================
// PUBLIC HEALTH & CONFIG STATUS (never exposes secrets)
// ============================================================

app.get('/api/health', (_req: Request, res: Response) => {
  const cfg = getSupabaseConfig();
  res.json({
    status: 'ok',
    supabaseConfigured: cfg.supabaseConfigured,
    geminiConfigured: cfg.geminiConfigured,
  });
});

app.get('/api/config/status', (_req: Request, res: Response) => {
  const cfg = getSupabaseConfig();
  res.json({
    supabaseConfigured: cfg.supabaseConfigured,
    geminiConfigured: cfg.geminiConfigured,
    missingVars: cfg.missingVars,
  });
});

// ============================================================
// PROFILE ROUTES
// ============================================================

app.get('/api/profile', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', req.userId!)
      .single();

    if (error) {
      res.status(500).json({ error: error.message });
      return;
    }

    // Backfill blank profile fields from the verified Supabase Auth token identity without overwriting user edits
    const backfill: Record<string, string> = {};
    if (req.userEmail && (!data.email || !String(data.email).trim())) {
      backfill.email = req.userEmail;
    }
    if (req.userFullName && (!data.full_name || !String(data.full_name).trim())) {
      backfill.full_name = req.userFullName;
    }
    if (Object.keys(backfill).length > 0) {
      await supabase.from('profiles').update(backfill).eq('id', req.userId!);
      Object.assign(data, backfill);
    }

    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load profile.' });
  }
});

app.put('/api/profile', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const schema = z.object({
    full_name: z.string().trim().min(1).max(120).optional(),
    company_name: z.string().trim().max(160).nullable().optional(),
    default_scoring_weights: scoringWeightsSchema.optional(),
    default_score_thresholds: scoreThresholdsSchema.optional(),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid profile data.', details: parsed.error.flatten() });
    return;
  }

  try {
    const supabase = getSupabaseAdmin();
    const updates: Record<string, unknown> = {};
    if (parsed.data.full_name !== undefined) updates.full_name = parsed.data.full_name;
    if (parsed.data.company_name !== undefined) updates.company_name = parsed.data.company_name;
    if (parsed.data.default_scoring_weights) {
      updates.default_scoring_weights = normalizeWeights(parsed.data.default_scoring_weights);
    }
    if (parsed.data.default_score_thresholds) {
      updates.default_score_thresholds = normalizeThresholds(parsed.data.default_score_thresholds);
    }

    const { data, error } = await supabase
      .from('profiles')
      .update(updates)
      .eq('id', req.userId!)
      .select('*')
      .single();

    if (error) {
      res.status(500).json({ error: error.message });
      return;
    }
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update profile.' });
  }
});

// ============================================================
// JOBS ROUTES
// ============================================================

app.get('/api/jobs', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from('jobs')
      .select('*')
      .eq('recruiter_id', req.userId!)
      .order('created_at', { ascending: false });

    if (error) {
      res.status(500).json({ error: error.message });
      return;
    }
    res.json(data || []);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load jobs.' });
  }
});

app.post('/api/jobs', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const parsed = jobSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid job opening details.', details: parsed.error.flatten() });
    return;
  }

  try {
    const supabase = getSupabaseAdmin();
    const payload = {
      ...parsed.data,
      recruiter_id: req.userId!,
      scoring_weights: normalizeWeights(parsed.data.scoring_weights),
      score_thresholds: normalizeThresholds(parsed.data.score_thresholds),
    };

    const { data, error } = await supabase.from('jobs').insert(payload).select('*').single();
    if (error) {
      res.status(500).json({ error: error.message });
      return;
    }
    res.status(201).json(data);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to create job.' });
  }
});

app.put('/api/jobs/:id', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  if (!uuidSchema.safeParse(req.params.id).success) {
    res.status(400).json({ error: 'Invalid job ID.' });
    return;
  }

  const parsed = jobSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid job update data.', details: parsed.error.flatten() });
    return;
  }

  try {
    const supabase = getSupabaseAdmin();
    const updates: Record<string, unknown> = { ...parsed.data };
    if (parsed.data.scoring_weights) {
      updates.scoring_weights = normalizeWeights(parsed.data.scoring_weights);
    }
    if (parsed.data.score_thresholds) {
      updates.score_thresholds = normalizeThresholds(parsed.data.score_thresholds);
    }

    const { data, error } = await supabase
      .from('jobs')
      .update(updates)
      .eq('id', req.params.id)
      .eq('recruiter_id', req.userId!)
      .select('*')
      .single();

    if (error || !data) {
      res.status(error ? 500 : 404).json({ error: error?.message || 'Job not found.' });
      return;
    }
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update job.' });
  }
});

app.delete('/api/jobs/:id', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  if (!uuidSchema.safeParse(req.params.id).success) {
    res.status(400).json({ error: 'Invalid job ID.' });
    return;
  }

  try {
    const supabase = getSupabaseAdmin();

    // Remove associated stored resume files before cascading delete
    const { data: cands } = await supabase
      .from('candidates')
      .select('resume_storage_path')
      .eq('job_id', req.params.id)
      .eq('recruiter_id', req.userId!);

    const paths = (cands || [])
      .map((c) => c.resume_storage_path)
      .filter((p): p is string => Boolean(p));

    let storageWarning: string | null = null;
    if (paths.length > 0) {
      const { error: storageErr } = await supabase.storage.from(RESUME_BUCKET).remove(paths);
      if (storageErr) {
        console.error('Failed to delete job resume files from storage:', storageErr.message);
        storageWarning = `Some resume files could not be removed from storage: ${storageErr.message}`;
      }
    }

    const { error } = await supabase
      .from('jobs')
      .delete()
      .eq('id', req.params.id)
      .eq('recruiter_id', req.userId!);

    if (error) {
      res.status(500).json({ error: error.message });
      return;
    }
    res.json({ deleted: true, id: req.params.id, storage_warning: storageWarning });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete job.' });
  }
});

// ============================================================
// RESUME UPLOAD, BATCH, SAMPLE & ANALYSIS ROUTES
// ============================================================

app.post(
  '/api/resumes/upload',
  requireAuth,
  upload.single('file'),
  async (req: AuthenticatedRequest, res: Response) => {
    const jobId = String(req.body?.jobId || '').trim();
    const rawBatchId = typeof req.body?.batchId === 'string' ? req.body.batchId.trim() : '';
    const batchId = rawBatchId && uuidSchema.safeParse(rawBatchId).success ? rawBatchId : null;

    if (!uuidSchema.safeParse(jobId).success) {
      res.status(400).json({ error: 'A valid jobId is required.' });
      return;
    }
    if (!req.file) {
      res.status(400).json({ error: 'Please select a PDF or DOCX resume file.' });
      return;
    }

    try {
      const supabase = getSupabaseAdmin();
      const { data: job } = await supabase
        .from('jobs')
        .select('id')
        .eq('id', jobId)
        .eq('recruiter_id', req.userId!)
        .maybeSingle();

      if (!job) {
        res.status(404).json({ error: 'Selected job opening not found.' });
        return;
      }

      // Verify ownership of batchId if supplied
      let verifiedBatchId: string | null = null;
      if (batchId) {
        const { data: batchRow } = await supabase
          .from('resume_batches')
          .select('id')
          .eq('id', batchId)
          .eq('recruiter_id', req.userId!)
          .eq('job_id', jobId)
          .maybeSingle();
        verifiedBatchId = batchRow?.id ?? null;
      }

      const result = await processSingleUploadedFile({
        recruiterId: req.userId!,
        jobId,
        batchId: verifiedBatchId,
        fileName: req.file.originalname,
        mimeType: req.file.mimetype,
        buffer: req.file.buffer,
      });

      if (!result.ok) {
        res.status(result.duplicate ? 409 : 400).json(result);
        return;
      }
      res.status(201).json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Upload failed.' });
    }
  }
);

app.post(
  '/api/resumes/batch',
  requireAuth,
  upload.array('files', 20),
  async (req: AuthenticatedRequest, res: Response) => {
    const jobId = String(req.body?.jobId || '').trim();
    const batchName = String(req.body?.batchName || `Batch ${new Date().toLocaleDateString()}`).slice(0, 120);

    if (!uuidSchema.safeParse(jobId).success) {
      res.status(400).json({ error: 'A valid jobId is required.' });
      return;
    }

    const files = (req.files as Express.Multer.File[]) || [];
    if (files.length === 0) {
      res.status(400).json({ error: 'No resume files were uploaded.' });
      return;
    }

    try {
      const supabase = getSupabaseAdmin();
      const { data: job } = await supabase
        .from('jobs')
        .select('id')
        .eq('id', jobId)
        .eq('recruiter_id', req.userId!)
        .maybeSingle();

      if (!job) {
        res.status(404).json({ error: 'Selected job opening not found.' });
        return;
      }

      const { data: batch, error: batchErr } = await supabase
        .from('resume_batches')
        .insert({
          recruiter_id: req.userId!,
          job_id: jobId,
          batch_name: batchName,
          total_files: files.length,
          status: 'processing',
        })
        .select('*')
        .single();

      if (batchErr || !batch) {
        res.status(500).json({ error: batchErr?.message || 'Failed to create resume batch.' });
        return;
      }

      const results = [];
      let processed = 0;
      let failed = 0;

      for (const f of files) {
        const result = await processSingleUploadedFile({
          recruiterId: req.userId!,
          jobId,
          batchId: batch.id,
          fileName: f.originalname,
          mimeType: f.mimetype,
          buffer: f.buffer,
        });
        results.push(result);
        if (result.ok) processed++;
        else failed++;
      }

      const finalStatus =
        failed === 0 ? 'completed' : processed === 0 ? 'failed' : 'partial_failure';

      const { data: updatedBatch } = await supabase
        .from('resume_batches')
        .update({
          processed_files: processed,
          failed_files: failed,
          status: finalStatus,
        })
        .eq('id', batch.id)
        .select('*')
        .single();

      res.status(201).json({
        batch: updatedBatch,
        summary: { total: files.length, processed, failed },
        results,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Batch upload failed.' });
    }
  }
);

app.get('/api/resumes/batches', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const supabase = getSupabaseAdmin();
    let query = supabase
      .from('resume_batches')
      .select('*')
      .eq('recruiter_id', req.userId!)
      .order('created_at', { ascending: false })
      .limit(30);

    const jobId = typeof req.query.jobId === 'string' ? req.query.jobId.trim() : '';
    if (jobId && uuidSchema.safeParse(jobId).success) {
      query = query.eq('job_id', jobId);
    }

    const { data, error } = await query;
    if (error) {
      res.status(500).json({ error: error.message });
      return;
    }
    res.json(data || []);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load upload batches.' });
  }
});

app.post('/api/resumes/batches', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const schema = z.object({
    jobId: z.string().uuid(),
    batchName: z.string().trim().min(1).max(120).optional(),
    totalFiles: z.number().int().min(1).max(20),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid batch metadata.' });
    return;
  }

  try {
    const supabase = getSupabaseAdmin();
    const { data: job } = await supabase
      .from('jobs')
      .select('id')
      .eq('id', parsed.data.jobId)
      .eq('recruiter_id', req.userId!)
      .maybeSingle();

    if (!job) {
      res.status(404).json({ error: 'Selected job opening not found.' });
      return;
    }

    const { data, error } = await supabase
      .from('resume_batches')
      .insert({
        recruiter_id: req.userId!,
        job_id: parsed.data.jobId,
        batch_name: parsed.data.batchName || `Upload ${new Date().toLocaleDateString()}`,
        total_files: parsed.data.totalFiles,
        status: 'processing',
      })
      .select('*')
      .single();

    if (error) {
      res.status(500).json({ error: error.message });
      return;
    }
    res.status(201).json(data);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to create batch.' });
  }
});

app.patch('/api/resumes/batches/:id', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  if (!uuidSchema.safeParse(req.params.id).success) {
    res.status(400).json({ error: 'Invalid batch ID.' });
    return;
  }
  const schema = z.object({
    totalFiles: z.number().int().min(0).max(100).optional(),
    processedFiles: z.number().int().min(0).max(100),
    failedFiles: z.number().int().min(0).max(100),
    status: z.enum(['pending', 'processing', 'completed', 'partial_failure', 'failed']),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid batch update payload.' });
    return;
  }

  try {
    const supabase = getSupabaseAdmin();
    const updates: Record<string, unknown> = {
      processed_files: parsed.data.processedFiles,
      failed_files: parsed.data.failedFiles,
      status: parsed.data.status,
    };
    if (parsed.data.totalFiles !== undefined) {
      updates.total_files = parsed.data.totalFiles;
    }

    const { data, error } = await supabase
      .from('resume_batches')
      .update(updates)
      .eq('id', req.params.id)
      .eq('recruiter_id', req.userId!)
      .select('*')
      .single();

    if (error) {
      res.status(500).json({ error: error.message });
      return;
    }
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update batch.' });
  }
});

app.post('/api/resumes/sample', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const supabase = getSupabaseAdmin();

    // Reuse existing sample job if present, otherwise create it
    let { data: sampleJob } = await supabase
      .from('jobs')
      .select('*')
      .eq('recruiter_id', req.userId!)
      .eq('is_sample', true)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!sampleJob) {
      const { data: createdJob, error: jobErr } = await supabase
        .from('jobs')
        .insert({
          ...SAMPLE_JOB_DATA,
          recruiter_id: req.userId!,
          scoring_weights: normalizeWeights(null),
          score_thresholds: normalizeThresholds(null),
          status: 'open',
        })
        .select('*')
        .single();

      if (jobErr || !createdJob) {
        res.status(500).json({ error: jobErr?.message || 'Failed to create sample job opening.' });
        return;
      }
      sampleJob = createdJob;
    }

    const sampleFiles = buildSampleResumeFiles();

    const { data: batch } = await supabase
      .from('resume_batches')
      .insert({
        recruiter_id: req.userId!,
        job_id: sampleJob.id,
        batch_name: 'Sample Demonstration Batch [DEMO]',
        total_files: sampleFiles.length,
        status: 'processing',
        is_sample: true,
      })
      .select('*')
      .single();

    const results = [];
    let processed = 0;
    let failed = 0;
    let duplicates = 0;

    for (const file of sampleFiles) {
      const out = await processSingleUploadedFile({
        recruiterId: req.userId!,
        jobId: sampleJob.id,
        batchId: batch?.id ?? null,
        fileName: file.fileName,
        mimeType: file.mimeType,
        buffer: file.buffer,
        isSample: true,
      });
      results.push(out);
      if (out.ok) processed++;
      else if (out.duplicate) duplicates++;
      else failed++;
    }

    if (batch) {
      await supabase
        .from('resume_batches')
        .update({
          processed_files: processed,
          failed_files: failed,
          status:
            processed > 0 || duplicates > 0
              ? failed > 0
                ? 'partial_failure'
                : 'completed'
              : 'failed',
        })
        .eq('id', batch.id);
    }

    // Return all sample candidates for this job so the client can run incremental Gemini analysis
    const { data: sampleCandidates } = await supabase
      .from('candidates')
      .select('id, name, file_name, processing_status, updated_at')
      .eq('recruiter_id', req.userId!)
      .eq('job_id', sampleJob.id)
      .order('created_at', { ascending: true });

    const staleAnalyzingCutoff = Date.now() - 90 * 1000;
    const pendingCandidates = (sampleCandidates || []).filter(
      (c) =>
        c.processing_status === 'uploaded' ||
        c.processing_status === 'extracted' ||
        c.processing_status === 'failed' ||
        (c.processing_status === 'analyzing' &&
          c.updated_at &&
          new Date(c.updated_at).getTime() < staleAnalyzingCutoff)
    );

    res.status(201).json({
      job: sampleJob,
      batch,
      summary: { total: sampleFiles.length, processed, duplicates, failed },
      results,
      sampleCandidates: sampleCandidates || [],
      pendingCandidates,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load sample resumes.' });
  }
});

app.delete('/api/resumes/sample', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const supabase = getSupabaseAdmin();

    // Only delete records strictly marked is_sample = true AND owned by caller
    const { data: sampleCandidates } = await supabase
      .from('candidates')
      .select('id, resume_storage_path')
      .eq('recruiter_id', req.userId!)
      .eq('is_sample', true);

    const paths = (sampleCandidates || [])
      .map((c) => c.resume_storage_path)
      .filter((p): p is string => Boolean(p));

    let storageWarning: string | null = null;
    if (paths.length > 0) {
      const { error: storageErr } = await supabase.storage.from(RESUME_BUCKET).remove(paths);
      if (storageErr) {
        console.error('Failed to remove sample resumes from storage:', storageErr.message);
        storageWarning = `Some demo files could not be removed from storage: ${storageErr.message}`;
      }
    }

    const { error: delCandErr } = await supabase
      .from('candidates')
      .delete()
      .eq('recruiter_id', req.userId!)
      .eq('is_sample', true);

    if (delCandErr) {
      res.status(500).json({ error: delCandErr.message });
      return;
    }

    const { error: delBatchErr } = await supabase
      .from('resume_batches')
      .delete()
      .eq('recruiter_id', req.userId!)
      .eq('is_sample', true);

    if (delBatchErr) {
      res.status(500).json({ error: delBatchErr.message });
      return;
    }

    const { error: delJobsErr } = await supabase
      .from('jobs')
      .delete()
      .eq('recruiter_id', req.userId!)
      .eq('is_sample', true);

    if (delJobsErr) {
      res.status(500).json({ error: delJobsErr.message });
      return;
    }

    res.json({
      deleted: true,
      removed_candidates: (sampleCandidates || []).length,
      storage_warning: storageWarning,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to reset demo data.' });
  }
});

app.post(
  '/api/resumes/analyze',
  requireAuth,
  aiLimiter,
  async (req: AuthenticatedRequest, res: Response) => {
    const schema = z.object({
      jobId: z.string().uuid(),
      candidateIds: z.array(z.string().uuid()).optional(),
      reanalyze: z.boolean().optional().default(false),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid analysis request.', details: parsed.error.flatten() });
      return;
    }

    if (!getSupabaseConfig().geminiConfigured) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not configured on the server.',
        code: 'GEMINI_NOT_CONFIGURED',
      });
      return;
    }

    try {
      const supabase = getSupabaseAdmin();
      let query = supabase
        .from('candidates')
        .select('id, name, processing_status, updated_at')
        .eq('recruiter_id', req.userId!)
        .eq('job_id', parsed.data.jobId);

      if (parsed.data.candidateIds && parsed.data.candidateIds.length > 0) {
        query = query.in('id', parsed.data.candidateIds);
      } else if (!parsed.data.reanalyze) {
        query = query.in('processing_status', ['uploaded', 'extracted', 'failed', 'analyzing']);
      }

      const { data: rawTargets, error: targetErr } = await query;
      if (targetErr) {
        res.status(500).json({ error: targetErr.message });
        return;
      }

      const staleCutoff = Date.now() - 90 * 1000;
      const targets = (rawTargets || []).filter((t) => {
        if (parsed.data.candidateIds?.length || parsed.data.reanalyze) return true;
        if (t.processing_status !== 'analyzing') return true;
        return !t.updated_at || new Date(t.updated_at).getTime() < staleCutoff;
      });

      if (!targets || targets.length === 0) {
        res.json({ analyzed: [], failed: [], message: 'No pending resumes to analyze for this job.' });
        return;
      }

      const analyzed: Array<{ candidateId: string; name: string; overall_score: number; recommendation: string }> = [];
      const failed: Array<{ candidateId: string; name: string; error: string }> = [];

      // Process sequentially in small controlled flow to respect Gemini rate limits cleanly
      for (const target of targets) {
        try {
          const out = await runAnalysisForCandidate(req.userId!, target.id);
          analyzed.push({
            candidateId: out.candidate.id,
            name: out.candidate.name,
            overall_score: out.analysis.overall_score,
            recommendation: out.analysis.recommendation,
          });
        } catch (err) {
          failed.push({
            candidateId: target.id,
            name: target.name,
            error: err instanceof Error ? err.message : 'Analysis failed.',
          });
        }
      }

      res.json({ analyzed, failed });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Analysis batch failed.' });
    }
  }
);

app.post(
  '/api/resumes/:id/retry',
  requireAuth,
  aiLimiter,
  async (req: AuthenticatedRequest, res: Response) => {
    if (!uuidSchema.safeParse(req.params.id).success) {
      res.status(400).json({ error: 'Invalid candidate ID.' });
      return;
    }

    try {
      const out = await runAnalysisForCandidate(req.userId!, req.params.id);
      res.json(out);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Retry failed.' });
    }
  }
);

// ============================================================
// CANDIDATE ROUTES
// ============================================================

app.get('/api/candidates', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const supabase = getSupabaseAdmin();
    let query = supabase
      .from('candidates')
      .select('*')
      .eq('recruiter_id', req.userId!)
      .order('created_at', { ascending: false });

    const jobId = typeof req.query.jobId === 'string' ? req.query.jobId.trim() : '';
    if (jobId && uuidSchema.safeParse(jobId).success) {
      query = query.eq('job_id', jobId);
    }

    const stage = typeof req.query.stage === 'string' ? req.query.stage.trim() : '';
    if (stage && stageEnum.safeParse(stage).success) {
      query = query.eq('current_stage', stage);
    }

    const { data, error } = await query;
    if (error) {
      res.status(500).json({ error: error.message });
      return;
    }

    let hydrated = await hydrateCandidatesWithLatestAnalysis(
      req.userId!,
      (data || []) as Candidate[]
    );

    const recommendation =
      typeof req.query.recommendation === 'string' ? req.query.recommendation.trim() : '';
    if (['Strong Fit', 'Potential', 'Skip'].includes(recommendation)) {
      hydrated = hydrated.filter((c) => c.latest_analysis?.recommendation === recommendation);
    }

    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
    if (search) {
      hydrated = hydrated.filter(
        (c) =>
          c.name.toLowerCase().includes(search) ||
          (c.email || '').toLowerCase().includes(search) ||
          c.file_name.toLowerCase().includes(search) ||
          (c.extracted_data?.technical_skills || []).some((s) => s.toLowerCase().includes(search))
      );
    }

    // Default ranking: highest overall score first, then newest
    hydrated.sort((a, b) => {
      const scoreA = a.latest_analysis?.overall_score ?? -1;
      const scoreB = b.latest_analysis?.overall_score ?? -1;
      if (scoreB !== scoreA) return scoreB - scoreA;
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    });

    res.json(hydrated);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load candidates.' });
  }
});

app.get('/api/candidates/:id', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  if (!uuidSchema.safeParse(req.params.id).success) {
    res.status(400).json({ error: 'Invalid candidate ID.' });
    return;
  }

  try {
    const supabase = getSupabaseAdmin();
    const { data: candidate, error } = await supabase
      .from('candidates')
      .select('*')
      .eq('id', req.params.id)
      .eq('recruiter_id', req.userId!)
      .single();

    if (error || !candidate) {
      res.status(error ? 500 : 404).json({ error: 'Candidate not found.' });
      return;
    }

    const [{ data: analyses }, { data: notes }, { data: history }, { data: job }] =
      await Promise.all([
        supabase
          .from('candidate_analyses')
          .select('*')
          .eq('candidate_id', candidate.id)
          .eq('recruiter_id', req.userId!)
          .order('created_at', { ascending: false })
          .limit(1),
        supabase
          .from('recruiter_notes')
          .select('*')
          .eq('candidate_id', candidate.id)
          .eq('recruiter_id', req.userId!)
          .order('created_at', { ascending: false }),
        supabase
          .from('candidate_status_history')
          .select('*')
          .eq('candidate_id', candidate.id)
          .eq('recruiter_id', req.userId!)
          .order('created_at', { ascending: false }),
        supabase
          .from('jobs')
          .select('id, title')
          .eq('id', candidate.job_id)
          .eq('recruiter_id', req.userId!)
          .maybeSingle(),
      ]);

    let signedResumeUrl: string | null = null;
    if (candidate.resume_storage_path) {
      const { data: signed } = await supabase.storage
        .from(RESUME_BUCKET)
        .createSignedUrl(candidate.resume_storage_path, 3600);
      signedResumeUrl = signed?.signedUrl || null;
    }

    const latestAnalysis = analyses?.[0]
      ? ({
          ...analyses[0],
          overall_score: Number(analyses[0].overall_score),
          skill_score: Number(analyses[0].skill_score),
          experience_score: Number(analyses[0].experience_score),
          project_score: Number(analyses[0].project_score),
          education_score: Number(analyses[0].education_score),
          preferred_skill_score: Number(analyses[0].preferred_skill_score),
        } as CandidateAnalysis)
      : null;

    const { raw_text: _omit, ...safeCandidate } = candidate as Candidate & { raw_text?: string };
    void _omit;

    res.json({
      ...safeCandidate,
      job_title: job?.title || null,
      latest_analysis: latestAnalysis,
      recruiter_notes: notes || [],
      status_history: history || [],
      signed_resume_url: signedResumeUrl,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load candidate details.' });
  }
});

app.delete('/api/candidates/:id', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  if (!uuidSchema.safeParse(req.params.id).success) {
    res.status(400).json({ error: 'Invalid candidate ID.' });
    return;
  }

  try {
    const supabase = getSupabaseAdmin();
    const { data: cand } = await supabase
      .from('candidates')
      .select('id, resume_storage_path')
      .eq('id', req.params.id)
      .eq('recruiter_id', req.userId!)
      .maybeSingle();

    if (!cand) {
      res.status(404).json({ error: 'Candidate not found.' });
      return;
    }

    let storageWarning: string | null = null;
    if (cand.resume_storage_path) {
      const { error: storageErr } = await supabase.storage
        .from(RESUME_BUCKET)
        .remove([cand.resume_storage_path]);
      if (storageErr) {
        console.error('Failed to delete candidate resume from storage:', storageErr.message);
        storageWarning = `Resume file could not be removed from storage: ${storageErr.message}`;
      }
    }

    const { error } = await supabase
      .from('candidates')
      .delete()
      .eq('id', req.params.id)
      .eq('recruiter_id', req.userId!);

    if (error) {
      res.status(500).json({ error: error.message });
      return;
    }

    res.json({ deleted: true, id: req.params.id, storage_warning: storageWarning });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete candidate.' });
  }
});

app.post('/api/candidates/compare', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const schema = z.object({
    candidateIds: z.array(z.string().uuid()).min(2).max(4),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Select between 2 and 4 candidates to compare.' });
    return;
  }

  try {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from('candidates')
      .select('*')
      .eq('recruiter_id', req.userId!)
      .in('id', parsed.data.candidateIds);

    if (error) {
      res.status(500).json({ error: error.message });
      return;
    }

    const hydrated = await hydrateCandidatesWithLatestAnalysis(
      req.userId!,
      (data || []) as Candidate[]
    );
    res.json({ candidates: hydrated });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to compare candidates.' });
  }
});

app.post(
  '/api/candidates/:id/shortlist',
  requireAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    if (!uuidSchema.safeParse(req.params.id).success) {
      res.status(400).json({ error: 'Invalid candidate ID.' });
      return;
    }

    const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, 1000) : null;

    try {
      const supabase = getSupabaseAdmin();
      const { data: current } = await supabase
        .from('candidates')
        .select('id, current_stage')
        .eq('id', req.params.id)
        .eq('recruiter_id', req.userId!)
        .single();

      if (!current) {
        res.status(404).json({ error: 'Candidate not found.' });
        return;
      }

      const { data: updated, error } = await supabase
        .from('candidates')
        .update({ current_stage: 'Shortlisted' })
        .eq('id', req.params.id)
        .eq('recruiter_id', req.userId!)
        .select('*')
        .single();

      if (error) {
        res.status(500).json({ error: error.message });
        return;
      }

      await supabase.from('candidate_status_history').insert({
        candidate_id: current.id,
        recruiter_id: req.userId!,
        previous_status: current.current_stage,
        new_status: 'Shortlisted',
        notes: notes || 'Shortlisted by recruiter',
      });

      res.json(updated);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to shortlist candidate.' });
    }
  }
);

app.put(
  '/api/candidates/:id/status',
  requireAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    if (!uuidSchema.safeParse(req.params.id).success) {
      res.status(400).json({ error: 'Invalid candidate ID.' });
      return;
    }

    const schema = z.object({
      status: stageEnum,
      notes: z.string().trim().max(1000).optional(),
      rejection_reason: z.string().trim().max(1000).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid recruitment stage.' });
      return;
    }

    const normalizedNextStage = normalizeStage(parsed.data.status);

    try {
      const supabase = getSupabaseAdmin();
      const { data: current } = await supabase
        .from('candidates')
        .select('id, name, current_stage')
        .eq('id', req.params.id)
        .eq('recruiter_id', req.userId!)
        .single();

      if (!current) {
        res.status(404).json({ error: 'Candidate not found.' });
        return;
      }

      const updatePatch: Record<string, unknown> = { current_stage: normalizedNextStage };
      if (parsed.data.rejection_reason) {
        updatePatch.rejection_reason = parsed.data.rejection_reason;
      }

      let { data: updated, error } = await supabase
        .from('candidates')
        .update(updatePatch)
        .eq('id', req.params.id)
        .eq('recruiter_id', req.userId!)
        .select('*')
        .single();

      // Fallback if migration 0003 CHECK constraint hasn't been executed yet
      if (error && /check constraint|rejection_reason/i.test(error.message)) {
        const legacyStage =
          normalizedNextStage === 'Interview Scheduled' || normalizedNextStage === 'Interview Completed'
            ? 'Interview'
            : normalizedNextStage === 'Rejected'
            ? 'Declined'
            : normalizedNextStage;
        const retry = await supabase
          .from('candidates')
          .update({ current_stage: legacyStage })
          .eq('id', req.params.id)
          .eq('recruiter_id', req.userId!)
          .select('*')
          .single();
        updated = retry.data;
        error = retry.error;
      }

      if (error) {
        res.status(500).json({ error: error.message });
        return;
      }

      const noteText =
        parsed.data.notes ||
        (parsed.data.rejection_reason ? `Reason: ${parsed.data.rejection_reason}` : null);

      await supabase.from('candidate_status_history').insert({
        candidate_id: current.id,
        recruiter_id: req.userId!,
        previous_status: current.current_stage,
        new_status: updated?.current_stage || normalizedNextStage,
        notes: noteText,
      });

      await logAuditEvent(supabase, {
        recruiterId: req.userId!,
        action: 'candidate_stage_updated',
        entityType: 'candidate',
        entityId: current.id,
        entityName: current.name,
        details: { from: current.current_stage, to: normalizedNextStage },
      });

      res.json(updated);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update status.' });
    }
  }
);

app.post(
  '/api/candidates/:id/notes',
  requireAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    if (!uuidSchema.safeParse(req.params.id).success) {
      res.status(400).json({ error: 'Invalid candidate ID.' });
      return;
    }

    const schema = z.object({ note: z.string().trim().min(1).max(2000) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Note text cannot be empty.' });
      return;
    }

    try {
      const supabase = getSupabaseAdmin();
      const { data: cand } = await supabase
        .from('candidates')
        .select('id')
        .eq('id', req.params.id)
        .eq('recruiter_id', req.userId!)
        .maybeSingle();

      if (!cand) {
        res.status(404).json({ error: 'Candidate not found.' });
        return;
      }

      const { data, error } = await supabase
        .from('recruiter_notes')
        .insert({
          candidate_id: cand.id,
          recruiter_id: req.userId!,
          note: parsed.data.note,
        })
        .select('*')
        .single();

      if (error) {
        res.status(500).json({ error: error.message });
        return;
      }
      res.status(201).json(data);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to add note.' });
    }
  }
);

app.post(
  '/api/jobs/:id/recalculate',
  requireAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    if (!uuidSchema.safeParse(req.params.id).success) {
      res.status(400).json({ error: 'Invalid job ID.' });
      return;
    }

    try {
      const supabase = getSupabaseAdmin();
      const { data: jobRow } = await supabase
        .from('jobs')
        .select('*')
        .eq('id', req.params.id)
        .eq('recruiter_id', req.userId!)
        .single();

      if (!jobRow) {
        res.status(404).json({ error: 'Job opening not found.' });
        return;
      }

      const job = jobRow as Job;
      const { data: analyses } = await supabase
        .from('candidate_analyses')
        .select('*')
        .eq('job_id', job.id)
        .eq('recruiter_id', req.userId!)
        .order('created_at', { ascending: false });

      const seen = new Set<string>();
      let recalculated = 0;

      for (const a of analyses || []) {
        if (seen.has(a.candidate_id)) continue;
        seen.add(a.candidate_id);

        const evidenceInput: StructuredEvidenceInput = {
          overview: a.evidence?.overview || '',
          matched_skills: a.matched_skills || [],
          partial_matches: a.partial_matches || [],
          missing_skills: a.missing_skills || [],
          matched_preferred_skills: a.matched_preferred_skills || [],
          experience_years_detected: a.evidence?.experience_years_detected ?? null,
          experience_alignment: a.evidence?.experience_alignment || 'unspecified',
          experience_summary: a.evidence?.experience_summary || '',
          relevant_projects: a.evidence?.relevant_projects || [],
          education_alignment: a.evidence?.education_alignment || 'missing_info',
          education_notes: a.evidence?.education_notes || '',
          strengths: a.strengths || [],
          gaps: a.gaps || [],
          verification_warnings: a.confidence_notes || [],
        };

        const rescored = computeCandidateScores(evidenceInput, {
          required_skills: job.required_skills || [],
          preferred_skills: job.preferred_skills || [],
          experience_min: job.experience_min || 0,
          experience_max: job.experience_max ?? null,
          qualifications: job.qualifications || [],
          scoring_weights: job.scoring_weights,
          score_thresholds: job.score_thresholds,
        });

        await supabase
          .from('candidate_analyses')
          .update({
            overall_score: rescored.overall_score,
            skill_score: rescored.skill_score,
            experience_score: rescored.experience_score,
            project_score: rescored.project_score,
            education_score: rescored.education_score,
            preferred_skill_score: rescored.preferred_skill_score,
            recommendation: rescored.recommendation,
            evidence: rescored.evidence,
            scoring_weights: rescored.normalized_weights,
          })
          .eq('id', a.id)
          .eq('recruiter_id', req.userId!);

        recalculated++;
      }

      res.json({ recalculated });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Recalculation failed.' });
    }
  }
);

// ============================================================
// AI GENERATION ENDPOINTS
// ============================================================

app.post(
  '/api/ai/generate-jd',
  requireAuth,
  aiLimiter,
  async (req: AuthenticatedRequest, res: Response) => {
    const schema = z.object({
      title: z.string().trim().min(2).max(180),
      companyName: z.string().trim().max(160).optional(),
      department: z.string().trim().max(120).optional(),
      location: z.string().trim().max(140).optional(),
      employmentType: z.string().trim().max(80).optional(),
      experienceRange: z.string().trim().max(80).optional(),
      requiredSkills: z.string().trim().max(2000).optional(),
      preferredSkills: z.string().trim().max(2000).optional(),
      responsibilities: z.string().trim().max(4000).optional(),
      qualifications: z.string().trim().max(2000).optional(),
      salary: z.string().trim().max(200).optional(),
      benefits: z.string().trim().max(2000).optional(),
      additionalNotes: z.string().trim().max(2000).optional(),
      roughJd: z.string().trim().max(8000).optional(),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please provide at least a job title.', details: parsed.error.flatten() });
      return;
    }

    try {
      const content = await generateJobPosting(parsed.data);
      res.json({ generated_content: content });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to generate job posting.' });
    }
  }
);

app.post(
  '/api/ai/recommend-platforms',
  requireAuth,
  aiLimiter,
  async (req: AuthenticatedRequest, res: Response) => {
    const schema = z.object({
      jobId: z.string().uuid().optional(),
      title: z.string().trim().min(2).max(180),
      location: z.string().trim().max(160).nullable().optional(),
      employmentType: z.string().trim().max(80).nullable().optional(),
      experienceRange: z.string().trim().max(80).nullable().optional(),
      requiredSkills: z.array(z.string()).optional(),
      description: z.string().trim().max(5000).optional(),
      industry: z.string().trim().max(120).optional(),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Provide job details to recommend recruitment platforms.' });
      return;
    }

    try {
      const supabase = getSupabaseAdmin();
      const { data: catalog, error: catErr } = await supabase
        .from('recruitment_platforms')
        .select('*')
        .order('platform_name', { ascending: true });

      if (catErr || !catalog || catalog.length === 0) {
        res.status(500).json({
          error: 'Recruitment platforms catalog is empty. Run the Supabase SQL migration first.',
        });
        return;
      }

      const recommendations = await recommendPlatforms(
        parsed.data,
        catalog as RecruitmentPlatform[]
      );

      // Persist platform recommendations against the linked jobId if supplied
      let persistedToJobId: string | null = null;
      if (parsed.data.jobId) {
        const { data: ownedJob } = await supabase
          .from('jobs')
          .select('id, title')
          .eq('id', parsed.data.jobId)
          .eq('recruiter_id', req.userId!)
          .maybeSingle();

        if (ownedJob) {
          const { data: existingPost } = await supabase
            .from('job_postings')
            .select('id')
            .eq('job_id', ownedJob.id)
            .eq('recruiter_id', req.userId!)
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle();

          if (existingPost) {
            await supabase
              .from('job_postings')
              .update({ platform_recommendations: recommendations })
              .eq('id', existingPost.id)
              .eq('recruiter_id', req.userId!);
            persistedToJobId = ownedJob.id;
          } else {
            const { error: insertErr } = await supabase.from('job_postings').insert({
              job_id: ownedJob.id,
              recruiter_id: req.userId!,
              generated_content: { professional_title: ownedJob.title },
              platform_recommendations: recommendations,
            });
            if (!insertErr) persistedToJobId = ownedJob.id;
          }
        }
      }

      res.json({ recommendations, jobId: persistedToJobId });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to generate platform recommendations.',
      });
    }
  }
);

app.post(
  '/api/ai/interview-questions',
  requireAuth,
  aiLimiter,
  async (req: AuthenticatedRequest, res: Response) => {
    const schema = z.object({ candidateId: z.string().uuid() });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid candidateId is required.' });
      return;
    }

    try {
      const supabase = getSupabaseAdmin();
      const { data: candidate } = await supabase
        .from('candidates')
        .select('*')
        .eq('id', parsed.data.candidateId)
        .eq('recruiter_id', req.userId!)
        .single();

      if (!candidate) {
        res.status(404).json({ error: 'Candidate not found.' });
        return;
      }

      const [{ data: job }, { data: analyses }] = await Promise.all([
        supabase
          .from('jobs')
          .select('*')
          .eq('id', candidate.job_id)
          .eq('recruiter_id', req.userId!)
          .single(),
        supabase
          .from('candidate_analyses')
          .select('*')
          .eq('candidate_id', candidate.id)
          .eq('recruiter_id', req.userId!)
          .order('created_at', { ascending: false })
          .limit(1),
      ]);

      if (!job) {
        res.status(404).json({ error: 'Associated job not found.' });
        return;
      }

      const questions = await generateInterviewQuestions(
        candidate as Candidate,
        job as Job,
        (analyses?.[0] as CandidateAnalysis) || null
      );

      // Persist interview question set if migration 0002 table exists
      let questionSet = null;
      let persisted = false;
      let persistenceWarning: string | null = null;
      const { data: savedSet, error: saveErr } = await supabase
        .from('interview_question_sets')
        .insert({
          candidate_id: candidate.id,
          job_id: job.id,
          recruiter_id: req.userId!,
          questions,
        })
        .select('*')
        .single();

      if (saveErr) {
        persistenceWarning =
          'Generated questions could not be saved to Supabase. Run supabase/migrations/0002_persistent_ai_artifacts.sql to enable persistence.';
      } else {
        questionSet = savedSet;
        persisted = true;
      }

      res.json({ questions, questionSet, persisted, persistenceWarning });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to generate interview questions.',
      });
    }
  }
);

app.get(
  '/api/candidates/:id/interview-questions',
  requireAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    if (!uuidSchema.safeParse(req.params.id).success) {
      res.status(400).json({ error: 'Invalid candidate ID.' });
      return;
    }
    try {
      const supabase = getSupabaseAdmin();
      const { data, error } = await supabase
        .from('interview_question_sets')
        .select('*')
        .eq('candidate_id', req.params.id)
        .eq('recruiter_id', req.userId!)
        .order('created_at', { ascending: false });

      if (error) {
        // Gracefully return empty if table hasn't been created yet with clear flag
        if (/relation .* does not exist|schema cache/i.test(error.message)) {
          res.json({ sets: [], migrationRequired: true });
          return;
        }
        res.status(500).json({ error: error.message });
        return;
      }
      res.json({ sets: data || [], migrationRequired: false });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load interview questions.' });
    }
  }
);

app.post(
  '/api/candidates/:id/interview-questions',
  requireAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    if (!uuidSchema.safeParse(req.params.id).success) {
      res.status(400).json({ error: 'Invalid candidate ID.' });
      return;
    }
    const schema = z.object({
      questions: z.array(
        z.object({
          category: z.enum([
            'Technical',
            'Programming',
            'Problem-Solving',
            'Project Deep-Dive',
            'Gap Verification',
            'Experience',
            'Behavioral',
            'Situational',
            'Communication',
            'Role-Specific',
          ]),
          difficulty: z.enum(['Beginner', 'Intermediate', 'Advanced']),
          question: z.string().trim().min(1),
          rationale: z.string().trim().default(''),
          what_to_listen_for: z.string().trim().default(''),
          evaluation_criteria: z.string().trim().optional(),
          follow_up_questions: z.array(z.string()).optional(),
        })
      ).min(1),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid interview question set.' });
      return;
    }

    try {
      const supabase = getSupabaseAdmin();
      const { data: cand } = await supabase
        .from('candidates')
        .select('id, job_id')
        .eq('id', req.params.id)
        .eq('recruiter_id', req.userId!)
        .maybeSingle();
      if (!cand) {
        res.status(404).json({ error: 'Candidate not found.' });
        return;
      }

      const { data, error } = await supabase
        .from('interview_question_sets')
        .insert({
          candidate_id: cand.id,
          job_id: cand.job_id,
          recruiter_id: req.userId!,
          questions: parsed.data.questions,
        })
        .select('*')
        .single();

      if (error) {
        res.status(500).json({ error: error.message });
        return;
      }
      res.status(201).json(data);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to save interview questions.' });
    }
  }
);

const emailDraftTypeEnum = z.enum([
  'outreach',
  'shortlist_confirmation',
  'interview_invitation',
  'interview_reminder',
  'follow_up',
  'selection',
  'offer',
  'rejection',
]);

app.post(
  '/api/ai/generate-email',
  requireAuth,
  aiLimiter,
  async (req: AuthenticatedRequest, res: Response) => {
    const schema = z.object({
      candidateId: z.string().uuid(),
      type: emailDraftTypeEnum,
      tone: z.enum(['professional', 'friendly', 'formal', 'concise', 'warm', 'executive']).optional(),
      customNotes: z.string().max(1500).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Provide candidateId and a valid email draft type.',
      });
      return;
    }

    try {
      const supabase = getSupabaseAdmin();
      const [{ data: candidate }, { data: profile }] = await Promise.all([
        supabase
          .from('candidates')
          .select('*')
          .eq('id', parsed.data.candidateId)
          .eq('recruiter_id', req.userId!)
          .single(),
        supabase.from('profiles').select('full_name').eq('id', req.userId!).maybeSingle(),
      ]);

      if (!candidate) {
        res.status(404).json({ error: 'Candidate not found.' });
        return;
      }

      const [{ data: job }, { data: analyses }] = await Promise.all([
        supabase
          .from('jobs')
          .select('*')
          .eq('id', candidate.job_id)
          .eq('recruiter_id', req.userId!)
          .single(),
        supabase
          .from('candidate_analyses')
          .select('*')
          .eq('candidate_id', candidate.id)
          .eq('recruiter_id', req.userId!)
          .order('created_at', { ascending: false })
          .limit(1),
      ]);

      if (!job) {
        res.status(404).json({ error: 'Associated job not found.' });
        return;
      }

      const draft = await generateEmailDraft(
        parsed.data.type as EmailDraftType,
        candidate as Candidate,
        job as Job,
        (analyses?.[0] as CandidateAnalysis) || null,
        profile?.full_name || 'Hiring Team',
        (parsed.data.tone || 'professional') as EmailTone,
        parsed.data.customNotes
      );

      // Persist email draft when migration 0002 table exists
      let persisted = false;
      let persistenceWarning: string | null = null;
      let savedDraft = { ...draft };

      const { data: savedRow, error: saveErr } = await supabase
        .from('email_drafts')
        .insert({
          candidate_id: candidate.id,
          job_id: job.id,
          recruiter_id: req.userId!,
          draft_type: draft.type,
          subject: draft.subject,
          body: draft.body,
        })
        .select('*')
        .single();

      if (saveErr) {
        persistenceWarning =
          'Draft generated, but could not be persisted. Run supabase/migrations/0002_persistent_ai_artifacts.sql to save drafts.';
      } else if (savedRow) {
        persisted = true;
        savedDraft = {
          id: savedRow.id,
          type: savedRow.draft_type,
          subject: savedRow.subject,
          body: savedRow.body,
          created_at: savedRow.created_at,
          updated_at: savedRow.updated_at,
        };
      }

      res.json({ draft: savedDraft, persisted, persistenceWarning });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to generate email draft.' });
    }
  }
);

app.get(
  '/api/candidates/:id/email-drafts',
  requireAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    if (!uuidSchema.safeParse(req.params.id).success) {
      res.status(400).json({ error: 'Invalid candidate ID.' });
      return;
    }
    try {
      const supabase = getSupabaseAdmin();
      const { data, error } = await supabase
        .from('email_drafts')
        .select('*')
        .eq('candidate_id', req.params.id)
        .eq('recruiter_id', req.userId!)
        .order('updated_at', { ascending: false });

      if (error) {
        if (/relation .* does not exist|schema cache/i.test(error.message)) {
          res.json({ drafts: [], migrationRequired: true });
          return;
        }
        res.status(500).json({ error: error.message });
        return;
      }
      res.json({ drafts: data || [], migrationRequired: false });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load email drafts.' });
    }
  }
);

app.post(
  '/api/candidates/:id/email-drafts',
  requireAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    if (!uuidSchema.safeParse(req.params.id).success) {
      res.status(400).json({ error: 'Invalid candidate ID.' });
      return;
    }
    const schema = z.object({
      type: emailDraftTypeEnum,
      tone: z.enum(['professional', 'friendly', 'formal', 'concise', 'warm', 'executive']).optional(),
      optional_context: z.string().max(1500).optional().nullable(),
      subject: z.string().trim().min(1).max(300),
      body: z.string().trim().min(1).max(10000),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Provide email type, subject, and body.' });
      return;
    }

    try {
      const supabase = getSupabaseAdmin();
      const { data: cand } = await supabase
        .from('candidates')
        .select('id, job_id')
        .eq('id', req.params.id)
        .eq('recruiter_id', req.userId!)
        .maybeSingle();
      if (!cand) {
        res.status(404).json({ error: 'Candidate not found.' });
        return;
      }

      const initialVersion = [
        {
          version: 1,
          subject: parsed.data.subject,
          body: parsed.data.body,
          tone: parsed.data.tone || 'professional',
          optional_context: parsed.data.optional_context?.trim() || null,
          reason: 'Saved draft',
          saved_at: new Date().toISOString(),
        },
      ];

      let insertRes = await supabase
        .from('email_drafts')
        .insert({
          candidate_id: cand.id,
          job_id: cand.job_id,
          recruiter_id: req.userId!,
          draft_type: parsed.data.type,
          tone: parsed.data.tone || 'professional',
          optional_context: parsed.data.optional_context?.trim() || null,
          status: 'draft',
          version_history: initialVersion,
          subject: parsed.data.subject,
          body: parsed.data.body,
        })
        .select('*')
        .single();

      if (insertRes.error) {
        insertRes = await supabase
          .from('email_drafts')
          .insert({
            candidate_id: cand.id,
            job_id: cand.job_id,
            recruiter_id: req.userId!,
            draft_type: parsed.data.type,
            subject: parsed.data.subject,
            body: parsed.data.body,
          })
          .select('*')
          .single();
      }

      if (insertRes.error) {
        res.status(500).json({ error: insertRes.error.message });
        return;
      }
      res.status(201).json(insertRes.data);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to save email draft.' });
    }
  }
);

app.put(
  '/api/email-drafts/:id',
  requireAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    if (!uuidSchema.safeParse(req.params.id).success) {
      res.status(400).json({ error: 'Invalid draft ID.' });
      return;
    }
    const schema = z.object({
      subject: z.string().trim().min(1).max(300),
      body: z.string().trim().min(1).max(10000),
      tone: z.enum(['professional', 'friendly', 'formal', 'concise', 'warm', 'executive']).optional(),
      optional_context: z.string().max(1500).optional().nullable(),
      version_reason: z.string().max(120).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Subject and body cannot be empty.' });
      return;
    }

    try {
      const supabase = getSupabaseAdmin();
      const { data: existing, error: existingErr } = await supabase
        .from('email_drafts')
        .select('*')
        .eq('id', req.params.id)
        .eq('recruiter_id', req.userId!)
        .single();

      if (existingErr || !existing) {
        res.status(existingErr ? 500 : 404).json({ error: existingErr?.message || 'Draft not found.' });
        return;
      }

      const prevHistory = Array.isArray(existing.version_history) ? existing.version_history : [];
      const changed =
        existing.subject !== parsed.data.subject ||
        existing.body !== parsed.data.body ||
        (parsed.data.tone && parsed.data.tone !== existing.tone);

      let nextHistory = prevHistory;
      if (changed) {
        const nextVersion =
          prevHistory.reduce(
            (max: number, item: { version?: number }) => Math.max(max, item?.version || 0),
            0
          ) + 1;
        nextHistory = [
          ...prevHistory,
          {
            version: prevHistory.length === 0 ? 1 : nextVersion,
            subject: existing.subject,
            body: existing.body,
            tone: existing.tone || 'professional',
            optional_context: existing.optional_context ?? null,
            reason: parsed.data.version_reason || 'Saved revision (previous version)',
            saved_at: existing.updated_at || existing.created_at || new Date().toISOString(),
          },
        ].slice(-25);
      }

      let updateRes = await supabase
        .from('email_drafts')
        .update({
          subject: parsed.data.subject,
          body: parsed.data.body,
          tone: parsed.data.tone || existing.tone || 'professional',
          optional_context:
            parsed.data.optional_context !== undefined
              ? parsed.data.optional_context?.trim() || null
              : existing.optional_context ?? null,
          version_history: nextHistory,
        })
        .eq('id', req.params.id)
        .eq('recruiter_id', req.userId!)
        .select('*')
        .single();

      if (updateRes.error) {
        // Fallback when migration 0004 columns have not been applied yet
        updateRes = await supabase
          .from('email_drafts')
          .update({ subject: parsed.data.subject, body: parsed.data.body })
          .eq('id', req.params.id)
          .eq('recruiter_id', req.userId!)
          .select('*')
          .single();
      }

      if (updateRes.error || !updateRes.data) {
        res.status(updateRes.error ? 500 : 404).json({
          error: updateRes.error?.message || 'Draft not found.',
        });
        return;
      }
      res.json(updateRes.data);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update email draft.' });
    }
  }
);

app.delete(
  '/api/email-drafts/:id',
  requireAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    if (!uuidSchema.safeParse(req.params.id).success) {
      res.status(400).json({ error: 'Invalid draft ID.' });
      return;
    }
    try {
      const supabase = getSupabaseAdmin();
      const { error } = await supabase
        .from('email_drafts')
        .delete()
        .eq('id', req.params.id)
        .eq('recruiter_id', req.userId!);

      if (error) {
        res.status(500).json({ error: error.message });
        return;
      }
      res.json({ deleted: true, id: req.params.id });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete email draft.' });
    }
  }
);

// ============================================================
// PLATFORMS & SAVED JOB POSTINGS
// ============================================================

app.get('/api/platforms', requireAuth, async (_req: AuthenticatedRequest, res: Response) => {
  try {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from('recruitment_platforms')
      .select('*')
      .order('platform_name', { ascending: true });

    if (error) {
      res.status(500).json({ error: error.message });
      return;
    }
    res.json(data || []);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load platforms.' });
  }
});

app.get('/api/job-postings', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from('job_postings')
      .select('*')
      .eq('recruiter_id', req.userId!)
      .order('updated_at', { ascending: false });

    if (error) {
      res.status(500).json({ error: error.message });
      return;
    }
    res.json(data || []);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load saved job postings.' });
  }
});

app.post('/api/job-postings', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const schema = z.object({
    job_id: z.string().uuid(),
    posting_title: z.string().trim().max(200).optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
    generated_content: z.record(z.string(), z.unknown()),
    platform_recommendations: z.array(z.record(z.string(), z.unknown())).optional().default([]),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid job posting payload.' });
    return;
  }

  try {
    const supabase = getSupabaseAdmin();
    const { data: job } = await supabase
      .from('jobs')
      .select('id')
      .eq('id', parsed.data.job_id)
      .eq('recruiter_id', req.userId!)
      .maybeSingle();

    if (!job) {
      res.status(404).json({ error: 'Job opening not found.' });
      return;
    }

    const insertPayload: Record<string, unknown> = {
      job_id: parsed.data.job_id,
      recruiter_id: req.userId!,
      generated_content: parsed.data.generated_content,
      platform_recommendations: parsed.data.platform_recommendations,
    };
    if (parsed.data.posting_title) insertPayload.posting_title = parsed.data.posting_title;
    if (parsed.data.metadata) insertPayload.metadata = parsed.data.metadata;

    let { data, error } = await supabase
      .from('job_postings')
      .insert(insertPayload)
      .select('*')
      .single();

    // Backwards-compatible fallback if migration 0002 optional columns are not applied yet
    if (error && /column .* does not exist|schema cache/i.test(error.message)) {
      delete insertPayload.posting_title;
      delete insertPayload.metadata;
      const retry = await supabase.from('job_postings').insert(insertPayload).select('*').single();
      data = retry.data;
      error = retry.error;
    }

    if (error) {
      res.status(500).json({ error: error.message });
      return;
    }
    res.status(201).json(data);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to save job posting.' });
  }
});

app.put('/api/job-postings/:id', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  if (!uuidSchema.safeParse(req.params.id).success) {
    res.status(400).json({ error: 'Invalid job posting ID.' });
    return;
  }
  const schema = z.object({
    posting_title: z.string().trim().max(200).optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
    generated_content: z.record(z.string(), z.unknown()).optional(),
    platform_recommendations: z.array(z.record(z.string(), z.unknown())).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid job posting update.' });
    return;
  }

  try {
    const supabase = getSupabaseAdmin();
    const updates: Record<string, unknown> = { ...parsed.data };
    let { data, error } = await supabase
      .from('job_postings')
      .update(updates)
      .eq('id', req.params.id)
      .eq('recruiter_id', req.userId!)
      .select('*')
      .single();

    if (error && /column .* does not exist|schema cache/i.test(error.message)) {
      delete updates.posting_title;
      delete updates.metadata;
      const retry = await supabase
        .from('job_postings')
        .update(updates)
        .eq('id', req.params.id)
        .eq('recruiter_id', req.userId!)
        .select('*')
        .single();
      data = retry.data;
      error = retry.error;
    }

    if (error || !data) {
      res.status(error ? 500 : 404).json({ error: error?.message || 'Job posting not found.' });
      return;
    }
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update job posting.' });
  }
});

// ============================================================
// DASHBOARD ANALYTICS (strictly from real Supabase records)
// ============================================================

app.get('/api/dashboard/analytics', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const supabase = getSupabaseAdmin();
    const jobId = typeof req.query.jobId === 'string' && uuidSchema.safeParse(req.query.jobId).success
      ? req.query.jobId
      : null;
    const rangeParam = typeof req.query.range === 'string' ? req.query.range : 'all';
    let sinceIso: string | null = null;
    if (rangeParam === '7d') sinceIso = new Date(Date.now() - 7 * 86400000).toISOString();
    else if (rangeParam === '30d') sinceIso = new Date(Date.now() - 30 * 86400000).toISOString();
    else if (rangeParam === '90d') sinceIso = new Date(Date.now() - 90 * 86400000).toISOString();

    let candQuery = supabase
      .from('candidates')
      .select('id, name, current_stage, processing_status, job_id, created_at')
      .eq('recruiter_id', req.userId!)
      .order('created_at', { ascending: false });

    let analysesQuery = supabase
      .from('candidate_analyses')
      .select('candidate_id, overall_score, recommendation, created_at, job_id')
      .eq('recruiter_id', req.userId!)
      .order('created_at', { ascending: false });

    if (jobId) {
      candQuery = candQuery.eq('job_id', jobId);
      analysesQuery = analysesQuery.eq('job_id', jobId);
    }
    if (sinceIso) {
      candQuery = candQuery.gte('created_at', sinceIso);
      analysesQuery = analysesQuery.gte('created_at', sinceIso);
    }

    const [{ data: jobsData }, { data: candidates }, { data: analyses }, { data: history }, interviewsRes] =
      await Promise.all([
        supabase
          .from('jobs')
          .select('id, title, department, status, created_at')
          .eq('recruiter_id', req.userId!)
          .order('created_at', { ascending: false }),
        candQuery,
        analysesQuery,
        supabase
          .from('candidate_status_history')
          .select('id, candidate_id, previous_status, new_status, notes, created_at')
          .eq('recruiter_id', req.userId!)
          .order('created_at', { ascending: false })
          .limit(15),
        supabase
          .from('interviews')
          .select('*')
          .eq('recruiter_id', req.userId!)
          .eq('status', 'scheduled')
          .gte('scheduled_at', new Date(Date.now() - 3600000).toISOString())
          .order('scheduled_at', { ascending: true })
          .limit(8),
      ]);

    const jobsList = jobsData || [];
    const jobTitleMap = new Map(jobsList.map((j) => [j.id, j.title]));
    const candList = candidates || [];
    const candMap = new Map(candList.map((c) => [c.id, c.name]));

    const latestByCandidate = new Map<string, { overall_score: number; recommendation: string }>();
    for (const a of analyses || []) {
      if (!latestByCandidate.has(a.candidate_id)) {
        latestByCandidate.set(a.candidate_id, {
          overall_score: Number(a.overall_score),
          recommendation: a.recommendation,
        });
      }
    }

    const scoredValues = Array.from(latestByCandidate.values());
    const strongFitCount = scoredValues.filter((s) => s.recommendation === 'Strong Fit').length;
    const potentialCount = scoredValues.filter((s) => s.recommendation === 'Potential').length;
    const skipCount = scoredValues.filter((s) => s.recommendation === 'Skip').length;
    const avgScore =
      scoredValues.length > 0
        ? Math.round(scoredValues.reduce((sum, s) => sum + s.overall_score, 0) / scoredValues.length)
        : 0;

    const stageCounts = new Map<RecruitmentStage, number>();
    RECRUITMENT_STAGES.forEach((s) => stageCounts.set(s, 0));
    for (const c of candList) {
      const s = normalizeStage(c.current_stage);
      stageCounts.set(s, (stageCounts.get(s) || 0) + 1);
    }

    const shortlisted = stageCounts.get('Shortlisted') || 0;
    const interviewScheduled = stageCounts.get('Interview Scheduled') || 0;
    const interviewCompleted = stageCounts.get('Interview Completed') || 0;
    const selected = stageCounts.get('Selected') || 0;
    const rejected = stageCounts.get('Rejected') || 0;
    const totalResumes = candList.length;
    const totalEverShortlisted = shortlisted + interviewScheduled + interviewCompleted + selected;
    const totalEverInterviewed = interviewScheduled + interviewCompleted + selected;
    const screenedCount = scoredValues.length;

    const pct = (num: number, den: number) => (den > 0 ? Math.round((num / den) * 100) : 0);

    const buckets = [
      { bucket: '0–39', min: 0, max: 39.99 },
      { bucket: '40–59', min: 40, max: 59.99 },
      { bucket: '60–79', min: 60, max: 79.99 },
      { bucket: '80–100', min: 80, max: 100 },
    ];
    const scoreDistribution = buckets.map((b) => ({
      bucket: b.bucket,
      count: scoredValues.filter((v) => v.overall_score >= b.min && v.overall_score <= b.max).length,
    }));

    const jobDistribution = jobsList.slice(0, 10).map((j) => {
      const jCands = candList.filter((c) => c.job_id === j.id);
      return {
        job_id: j.id,
        job_title: j.title,
        status: j.status,
        total: jCands.length,
        shortlisted: jCands.filter((c) =>
          ['Shortlisted', 'Interview Scheduled', 'Interview Completed', 'Selected'].includes(
            normalizeStage(c.current_stage)
          )
        ).length,
        selected: jCands.filter((c) => normalizeStage(c.current_stage) === 'Selected').length,
      };
    });

    const recentJobs = jobsList.slice(0, 5).map((j) => ({
      id: j.id,
      title: j.title,
      department: j.department,
      status: j.status,
      candidate_count: candList.filter((c) => c.job_id === j.id).length,
      created_at: j.created_at,
    }));

    const recentCandidates = candList.slice(0, 6).map((c) => {
      const latest = latestByCandidate.get(c.id);
      return {
        id: c.id,
        name: c.name,
        job_id: c.job_id,
        job_title: jobTitleMap.get(c.job_id) || 'Job Opening',
        current_stage: normalizeStage(c.current_stage),
        overall_score: latest ? latest.overall_score : null,
        recommendation: (latest?.recommendation || null) as 'Strong Fit' | 'Potential' | 'Skip' | null,
        created_at: c.created_at,
      };
    });

    const awaitingReviewCount =
      (stageCounts.get('Uploaded') || 0) + (stageCounts.get('Analyzed') || 0);
    const failedCount = candList.filter((c) => c.processing_status === 'failed').length;
    const draftJobsCount = jobsList.filter((j) => j.status === 'draft').length;

    const pendingActions: Array<{
      id: string;
      kind: 'review' | 'failed' | 'feedback' | 'draft_job';
      title: string;
      subtitle: string;
      href: string;
    }> = [];
    if (awaitingReviewCount > 0) {
      pendingActions.push({
        id: 'act-review',
        kind: 'review',
        title: `${awaitingReviewCount} candidate${awaitingReviewCount === 1 ? '' : 's'} awaiting review`,
        subtitle: 'Move analyzed profiles to shortlist or reject',
        href: '/candidates',
      });
    }
    if (failedCount > 0) {
      pendingActions.push({
        id: 'act-failed',
        kind: 'failed',
        title: `${failedCount} resume${failedCount === 1 ? '' : 's'} failed processing`,
        subtitle: 'Review errors or retry upload in Screener',
        href: '/screener',
      });
    }
    if (draftJobsCount > 0) {
      pendingActions.push({
        id: 'act-draft-jobs',
        kind: 'draft_job',
        title: `${draftJobsCount} draft job opening${draftJobsCount === 1 ? '' : 's'}`,
        subtitle: 'Publish open roles to start screening',
        href: '/jobs',
      });
    }

    const upcomingInterviews = (!interviewsRes.error && interviewsRes.data ? interviewsRes.data : []).map((i) => ({
      ...i,
      candidate_name: candMap.get(i.candidate_id) || 'Candidate',
      job_title: jobTitleMap.get(i.job_id) || 'Job Opening',
    }));

    const recentActivity = (history || [])
      .filter((h) => !jobId || candMap.has(h.candidate_id))
      .map((h) => ({
        id: h.id,
        candidate_id: h.candidate_id,
        candidate_name: candMap.get(h.candidate_id) || 'Candidate',
        previous_status: h.previous_status ? normalizeStage(h.previous_status) : null,
        new_status: normalizeStage(h.new_status),
        notes: h.notes,
        created_at: h.created_at,
      }));

    res.json({
      total_jobs: jobsList.length,
      active_jobs: jobsList.filter((j) => j.status === 'open').length,
      paused_jobs: jobsList.filter((j) => j.status === 'paused').length,
      closed_jobs: jobsList.filter((j) => j.status === 'closed').length,
      draft_jobs: draftJobsCount,
      total_resumes: totalResumes,
      analyzed_candidates: screenedCount,
      awaiting_review_count: awaitingReviewCount,
      strong_fit_count: strongFitCount,
      potential_count: potentialCount,
      skip_count: skipCount,
      shortlisted_count: shortlisted,
      interview_count: interviewScheduled,
      interview_completed_count: interviewCompleted,
      selected_count: selected,
      declined_count: rejected,
      rejected_count: rejected,
      average_match_score: avgScore,
      conversion_rates: {
        screened_to_shortlisted: pct(totalEverShortlisted, screenedCount),
        shortlisted_to_interview: pct(totalEverInterviewed, totalEverShortlisted),
        interview_to_selected: pct(selected, totalEverInterviewed),
        overall_selection_rate: pct(selected, totalResumes),
      },
      score_distribution: scoreDistribution,
      pipeline_distribution: RECRUITMENT_STAGES.map((stage) => ({
        stage,
        count: stageCounts.get(stage) || 0,
      })),
      job_distribution: jobDistribution,
      upcoming_interviews: upcomingInterviews,
      pending_actions: pendingActions,
      recent_jobs: recentJobs,
      recent_candidates: recentCandidates,
      recent_activity: recentActivity,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load analytics.' });
  }
});

// Mount extended enterprise routes
registerEnterpriseRoutes(app);
registerGmailRoutes(app);

// Unmatched API routes must always return JSON 404 (never fall through to index.html)
app.use('/api', (_req: Request, res: Response) => {
  res.status(404).json({
    success: false,
    error: 'API endpoint not found',
  });
});

// Handle multer / JSON parsing / API errors cleanly with appropriate HTTP status codes
app.use(
  (
    err: Error & { status?: number; statusCode?: number; type?: string },
    req: Request,
    res: Response,
    next: NextFunction
  ) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(400).json({
          success: false,
          error: 'File exceeds the 10 MB maximum upload limit.',
        });
        return;
      }
      res.status(400).json({ success: false, error: err.message });
      return;
    }
    if (err instanceof SyntaxError && err.type === 'entity.parse.failed') {
      res.status(400).json({
        success: false,
        error: 'Invalid JSON request body.',
      });
      return;
    }
    const status =
      typeof err.statusCode === 'number' && err.statusCode >= 400 && err.statusCode < 600
        ? err.statusCode
        : typeof err.status === 'number' && err.status >= 400 && err.status < 600
        ? err.status
        : 500;
    if (req.path === '/api' || req.path.startsWith('/api/') || err) {
      res.status(status).json({
        success: false,
        error: err.message || 'Internal server error.',
      });
      return;
    }
    next();
  }
);

// ============================================================
// VITE DEV MIDDLEWARE / PRODUCTION STATIC ASSETS
// ============================================================

const STATIC_ASSET_EXTENSION_REGEX =
  /\.(?:js|mjs|cjs|jsx|ts|tsx|css|map|json|png|jpe?g|gif|svg|ico|webp|avif|bmp|tiff?|woff2?|ttf|eot|otf|pdf|txt|xml|webmanifest|mp4|webm|ogg|mp3|wav|wasm|csv|zip)$/i;

function isStaticAssetPath(pathname: string): boolean {
  let decoded = pathname;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    // Keep raw pathname if percent-encoding is malformed
  }
  return (
    decoded === '/assets' ||
    decoded.startsWith('/assets/') ||
    decoded.startsWith('/src/') ||
    decoded.startsWith('/@vite/') ||
    decoded.startsWith('/@fs/') ||
    decoded.startsWith('/@id/') ||
    decoded.startsWith('/node_modules/') ||
    decoded === '/favicon.ico' ||
    decoded === '/robots.txt' ||
    decoded === '/sitemap.xml' ||
    decoded === '/manifest.json' ||
    decoded === '/site.webmanifest' ||
    STATIC_ASSET_EXTENSION_REGEX.test(decoded)
  );
}

function registerMissingResourceGuard() {
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.path === '/api' || req.path.startsWith('/api/')) {
      res.status(404).json({
        success: false,
        error: 'API endpoint not found',
      });
      return;
    }
    if (isStaticAssetPath(req.path)) {
      res.status(404).type('text/plain').send('Asset not found');
      return;
    }
    next();
  });
}

const VITE_DEPS_CACHE_DIR = path.join(os.tmpdir(), 'hireflow-vite-cache-v2');
const VITE_DEPS_DIR = path.join(VITE_DEPS_CACHE_DIR, 'deps');
const VITE_DEPS_METADATA_PATH = path.join(VITE_DEPS_DIR, '_metadata.json');

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function renameDirWithRetry(from: string, to: string, maxWaitMs = 25000): Promise<boolean> {
  const deadline = Date.now() + maxWaitMs;
  let backoffMs = 250;

  while (true) {
    try {
      if (fs.existsSync(to)) {
        fs.rmSync(to, { recursive: true, force: true });
      }
      fs.renameSync(from, to);
      return true;
    } catch (err: any) {
      const code = err?.code;
      const retryable = code === 'EPERM' || code === 'EACCES' || code === 'EBUSY';
      if (!retryable || Date.now() >= deadline) {
        return false;
      }
      await sleepMs(backoffMs);
      backoffMs = Math.min(backoffMs + 250, 1000);
    }
  }
}

async function recoverOrphanedViteDepsCache(maxWaitMs = 25000): Promise<void> {
  if (!fs.existsSync(VITE_DEPS_CACHE_DIR)) return;

  try {
    const entries = fs.readdirSync(VITE_DEPS_CACHE_DIR, { withFileTypes: true });
    const tempDirs = entries
      .filter((e) => e.isDirectory() && e.name.startsWith('deps_temp_'))
      .map((e) => {
        const full = path.join(VITE_DEPS_CACHE_DIR, e.name);
        const stat = fs.statSync(full);
        const hasMeta = fs.existsSync(path.join(full, '_metadata.json'));
        return { full, mtimeMs: stat.mtimeMs, hasMeta };
      })
      .sort((a, b) => b.mtimeMs - a.mtimeMs);

    if (!fs.existsSync(VITE_DEPS_METADATA_PATH)) {
      const validTemp = tempDirs.find((d) => d.hasMeta);
      if (validTemp) {
        await renameDirWithRetry(validTemp.full, VITE_DEPS_DIR, maxWaitMs);
      }
    }

    for (const d of tempDirs) {
      if (fs.existsSync(d.full)) {
        try {
          fs.rmSync(d.full, { recursive: true, force: true });
        } catch {
          // Ignore transient locks on leftover temp dirs; next cleanup will remove them
        }
      }
    }
  } catch {
    // Non-fatal; Vite will rebuild optimization cache if needed
  }
}

function isViteDepsCacheFresh(): boolean {
  if (!fs.existsSync(VITE_DEPS_METADATA_PATH)) return false;

  try {
    const metaMtime = fs.statSync(VITE_DEPS_METADATA_PATH).mtimeMs;
    const triggerFiles = [
      path.resolve(__dirname, 'vite.config.ts'),
      path.resolve(__dirname, 'package-lock.json'),
      path.resolve(__dirname, 'package.json'),
    ];
    for (const filePath of triggerFiles) {
      if (fs.existsSync(filePath) && fs.statSync(filePath).mtimeMs > metaMtime) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

function findCompletedTempDepsMeta(): string | null {
  if (!fs.existsSync(VITE_DEPS_CACHE_DIR)) return null;
  try {
    for (const entry of fs.readdirSync(VITE_DEPS_CACHE_DIR, { withFileTypes: true })) {
      if (entry.isDirectory() && entry.name.startsWith('deps_temp_')) {
        const meta = path.join(VITE_DEPS_CACHE_DIR, entry.name, '_metadata.json');
        if (fs.existsSync(meta)) return meta;
      }
    }
  } catch {
    // Ignore transient directory reads during bundling
  }
  return null;
}

async function ensureViteDepsCacheReady(
  createViteServer: typeof import('vite').createServer,
  indexHtmlPath: string
): Promise<void> {
  await recoverOrphanedViteDepsCache();
  if (isViteDepsCacheFresh()) return;

  console.log('[vite] Preparing optimized dependency cache...');
  // Remove stale deps folder before warming so Vite avoids renaming an old deps directory first
  if (fs.existsSync(VITE_DEPS_DIR)) {
    try {
      fs.rmSync(VITE_DEPS_DIR, { recursive: true, force: true });
    } catch {
      // Proceed even if old deps cannot be removed yet
    }
  }

  const { createLogger } = await import('vite');
  const baseLogger = createLogger();
  let sawEperm = false;
  const warmupLogger = {
    ...baseLogger,
    error(msg: string, options?: Parameters<typeof baseLogger.error>[1]) {
      // Suppress transient 5s EPERM rename errors during Windows Defender scans;
      // recoverOrphanedViteDepsCache below will wait and commit the completed bundle.
      if (msg.includes('error while updating dependencies') && msg.includes('EPERM')) {
        sawEperm = true;
        return;
      }
      baseLogger.error(msg, options);
    },
  };

  const warmupServer = await createViteServer({
    server: { middlewareMode: true },
    appType: 'custom',
    customLogger: warmupLogger,
  });

  try {
    const template = fs.existsSync(indexHtmlPath)
      ? await fs.promises.readFile(indexHtmlPath, 'utf-8')
      : '<html></html>';
    await warmupServer.transformIndexHtml('/', template);

    const bundleDeadline = Date.now() + 45000;
    let tempMetaFirstSeenAt: number | null = null;
    while (Date.now() < bundleDeadline) {
      if (fs.existsSync(VITE_DEPS_METADATA_PATH)) break;
      if (sawEperm) break;
      if (findCompletedTempDepsMeta()) {
        if (tempMetaFirstSeenAt === null) {
          tempMetaFirstSeenAt = Date.now();
        } else if (Date.now() - tempMetaFirstSeenAt >= 5500) {
          // Vite's 5s safeRename window has elapsed; promote via recoverOrphanedViteDepsCache
          break;
        }
      }
      await sleepMs(250);
    }
  } finally {
    await warmupServer.close();
  }

  await recoverOrphanedViteDepsCache(25000);
  if (fs.existsSync(VITE_DEPS_METADATA_PATH)) {
    console.log('[vite] Dependency cache ready.');
  }
}

async function startServer() {
  if (!IS_PROD) {
    const indexHtmlPath = path.resolve(__dirname, 'index.html');
    const { createServer: createViteServer } = await import('vite');
    await ensureViteDepsCacheReady(createViteServer, indexHtmlPath);

    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'custom',
    });

    app.use(vite.middlewares);
    registerMissingResourceGuard();

    app.get('*', async (req: Request, res: Response) => {
      try {
        const template = await fs.promises.readFile(indexHtmlPath, 'utf-8');
        const html = await vite.transformIndexHtml(req.originalUrl, template);
        res.status(200).set({ 'Content-Type': 'text/html; charset=utf-8' }).end(html);
      } catch (err) {
        if (err instanceof Error) {
          vite.ssrFixStacktrace(err);
          console.error('Failed to render index.html in dev mode:', err.message);
        }
        res.status(500).type('text/plain').send('Failed to load application.');
      }
    });
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    const distIndexPath = path.join(distDir, 'index.html');

    if (fs.existsSync(distDir) && fs.existsSync(distIndexPath)) {
      app.use(express.static(distDir, { index: false }));
      registerMissingResourceGuard();

      app.get('*', (_req: Request, res: Response) => {
        res.status(200).sendFile(distIndexPath);
      });
    } else {
      registerMissingResourceGuard();
      app.use((_req: Request, res: Response) => {
        res.status(503).json({
          success: false,
          error: 'Production build not found. Run npm run build first.',
        });
      });
    }
  }

  app.use((_req: Request, res: Response) => {
    res.status(404).type('text/plain').send('Not Found');
  });

  app.listen(PORT, '0.0.0.0', () => {
    const cfg = getSupabaseConfig();
    console.log(`HireFlow AI server running on http://localhost:${PORT}`);
    console.log(
      `Status: Supabase=${cfg.supabaseConfigured ? 'configured' : 'missing env'}, Gemini=${cfg.geminiConfigured ? 'configured' : 'missing env'}`
    );
  });
}

startServer().catch((err) => {
  console.error('Failed to start HireFlow AI server:', err);
  process.exit(1);
});
