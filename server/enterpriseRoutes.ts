import type { Express, Response } from 'express';
import { z } from 'zod';
import {
  getSupabaseAdmin,
  requireAuth,
  type AuthenticatedRequest,
} from './supabase.js';
import { logAuditEvent, createNotification, formatDbErrorMessage } from './audit.js';
import {
  generateEmailDraft,
  generateInterviewQuestions,
  regenerateEmailDraftPart,
  regenerateJobPostingSection,
  type VerifiedInterviewContext,
} from './gemini.js';
import type {
  Candidate,
  CandidateAnalysis,
  EmailDraftVersion,
  GeneratedJobPostingContent,
  Job,
} from '../src/types/index.js';

const EXPECTED_TABLES = [
  'profiles',
  'jobs',
  'resume_batches',
  'candidates',
  'candidate_analyses',
  'candidate_status_history',
  'recruiter_notes',
  'job_postings',
  'recruitment_platforms',
  'interview_question_sets',
  'email_drafts',
  'interviews',
  'notifications',
  'audit_logs',
  'job_templates',
  'recruiter_email_integrations',
  'email_send_logs',
];

const uuidSchema = z.string().uuid();

const interviewCreateSchema = z.object({
  job_id: z.string().uuid(),
  candidate_id: z.string().uuid(),
  scheduled_at: z.string().min(4).max(60),
  duration_minutes: z.coerce.number().int().min(10).max(480).default(45),
  interview_type: z.enum(['Video', 'Phone', 'In-Person', 'Technical Panel', 'HR Screening']).default('Video'),
  stage: z.string().trim().min(1).max(80).default('Technical Screening'),
  interviewer_name: z.string().trim().max(160).optional().nullable(),
  meeting_location: z.string().trim().max(400).optional().nullable(),
  notes: z.string().trim().max(3000).optional().nullable(),
});

const interviewUpdateSchema = z.object({
  scheduled_at: z.string().min(4).max(60).optional(),
  duration_minutes: z.coerce.number().int().min(10).max(480).optional(),
  interview_type: z.string().trim().min(1).max(60).optional(),
  stage: z.string().trim().min(1).max(80).optional(),
  interviewer_name: z.string().trim().max(160).optional().nullable(),
  meeting_location: z.string().trim().max(400).optional().nullable(),
  status: z.enum(['scheduled', 'completed', 'cancelled', 'no_show']).optional(),
  notes: z.string().trim().max(3000).optional().nullable(),
  feedback: z.string().trim().max(5000).optional().nullable(),
  evaluation_rating: z.coerce.number().int().min(1).max(5).optional().nullable(),
  evaluation_criteria: z
    .array(
      z.object({
        criterion: z.string().trim().min(1).max(120),
        score: z.coerce.number().min(1).max(5),
        notes: z.string().trim().max(500).optional(),
      })
    )
    .optional(),
  recommendation: z.enum(['Strong Hire', 'Hire', 'Hold', 'No Hire']).optional().nullable(),
});

const jobTemplateCreateSchema = z.object({
  template_name: z.string().trim().min(2).max(140),
  category: z.string().trim().max(80).optional().nullable(),
  job_title: z.string().trim().min(2).max(160),
  department: z.string().trim().max(120).optional().nullable(),
  employment_type: z.string().trim().max(80).optional().nullable(),
  experience_min: z.coerce.number().int().min(0).max(50).default(0),
  experience_max: z.coerce.number().int().min(0).max(50).optional().nullable(),
  description: z.string().max(15000).default(''),
  responsibilities: z.array(z.string().trim()).max(40).default([]),
  required_skills: z.array(z.string().trim()).max(60).default([]),
  preferred_skills: z.array(z.string().trim()).max(60).default([]),
  qualifications: z.array(z.string().trim()).max(40).default([]),
  generated_content: z.record(z.string(), z.unknown()).optional().nullable(),
});

const candidateEditSchema = z.object({
  name: z.string().trim().min(1).max(160).optional(),
  email: z.string().trim().email().max(200).optional().nullable().or(z.literal('')),
  phone: z.string().trim().max(50).optional().nullable(),
  extracted_data: z.record(z.string(), z.unknown()).optional().nullable(),
  rejection_reason: z.string().trim().max(1000).optional().nullable(),
});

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

const emailToneEnum = z.enum([
  'professional',
  'friendly',
  'formal',
  'concise',
  'warm',
  'executive',
]);

export function registerEnterpriseRoutes(app: Express): void {
  // ============================================================
  // SCHEMA DIAGNOSTICS
  // ============================================================
  app.get('/api/diagnostics/schema', requireAuth, async (_req: AuthenticatedRequest, res: Response) => {
    try {
      const supabase = getSupabaseAdmin();
      const checks = await Promise.all(
        EXPECTED_TABLES.map(async (name) => {
          const { error } = await supabase.from(name).select('*', { head: true, count: 'exact' }).limit(1);
          if (error) {
            return { name, exists: false, error: error.message };
          }
          return { name, exists: true };
        })
      );
      const missing_tables = checks.filter((c) => !c.exists).map((c) => c.name);
      res.json({
        ok: missing_tables.length === 0,
        tables: checks,
        missing_tables,
        migration_hint:
          missing_tables.length > 0
            ? "Run pending SQL migrations (0001, 0002, 0003) in Supabase SQL Editor and run: NOTIFY pgrst, 'reload schema';"
            : null,
      });
    } catch (err) {
      res.status(500).json({ error: formatDbErrorMessage(err) });
    }
  });

  // ============================================================
  // JOB QUICK ACTIONS (STATUS + DUPLICATE)
  // ============================================================
  app.patch('/api/jobs/:id/status', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const id = req.params.id;
      if (!uuidSchema.safeParse(id).success) {
        res.status(400).json({ error: 'Invalid job ID.' });
        return;
      }
      const parsed = z.object({ status: z.enum(['draft', 'open', 'paused', 'closed']) }).safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid status. Use draft, open, paused, or closed.' });
        return;
      }
      const supabase = getSupabaseAdmin();
      const { data, error } = await supabase
        .from('jobs')
        .update({ status: parsed.data.status })
        .eq('id', id)
        .eq('recruiter_id', req.userId!)
        .select('*')
        .single();

      if (error || !data) {
        res.status(404).json({ error: error ? formatDbErrorMessage(error) : 'Job opening not found.' });
        return;
      }

      await logAuditEvent(supabase, {
        recruiterId: req.userId!,
        action: 'job_status_updated',
        entityType: 'job',
        entityId: data.id,
        entityName: data.title,
        details: { new_status: parsed.data.status },
      });

      res.json({ job: data });
    } catch (err) {
      res.status(500).json({ error: formatDbErrorMessage(err) });
    }
  });

  app.post('/api/jobs/:id/duplicate', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const id = req.params.id;
      if (!uuidSchema.safeParse(id).success) {
        res.status(400).json({ error: 'Invalid job ID.' });
        return;
      }
      const supabase = getSupabaseAdmin();
      const { data: source, error: fetchErr } = await supabase
        .from('jobs')
        .select('*')
        .eq('id', id)
        .eq('recruiter_id', req.userId!)
        .single();

      if (fetchErr || !source) {
        res.status(404).json({ error: 'Source job opening not found.' });
        return;
      }

      const { data: created, error: createErr } = await supabase
        .from('jobs')
        .insert({
          recruiter_id: req.userId!,
          title: `${source.title} (Copy)`,
          company_name: source.company_name,
          department: source.department,
          location: source.location,
          employment_type: source.employment_type,
          experience_min: source.experience_min,
          experience_max: source.experience_max,
          description: source.description,
          responsibilities: source.responsibilities,
          required_skills: source.required_skills,
          preferred_skills: source.preferred_skills,
          qualifications: source.qualifications,
          salary_info: source.salary_info,
          benefits: source.benefits,
          scoring_weights: source.scoring_weights,
          score_thresholds: source.score_thresholds,
          status: 'draft',
          is_sample: false,
        })
        .select('*')
        .single();

      if (createErr || !created) {
        res.status(500).json({ error: createErr ? formatDbErrorMessage(createErr) : 'Failed to duplicate job.' });
        return;
      }

      await logAuditEvent(supabase, {
        recruiterId: req.userId!,
        action: 'job_duplicated',
        entityType: 'job',
        entityId: created.id,
        entityName: created.title,
        details: { source_job_id: id },
      });

      res.status(201).json({ job: created });
    } catch (err) {
      res.status(500).json({ error: formatDbErrorMessage(err) });
    }
  });

  // ============================================================
  // CANDIDATE PROFILE CORRECTION (EDIT EXTRACTED FIELDS)
  // ============================================================
  app.put('/api/candidates/:id', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const id = req.params.id;
      if (!uuidSchema.safeParse(id).success) {
        res.status(400).json({ error: 'Invalid candidate ID.' });
        return;
      }
      const parsed = candidateEditSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid candidate update payload.', details: parsed.error.flatten() });
        return;
      }

      const supabase = getSupabaseAdmin();
      const { data: existing, error: fetchErr } = await supabase
        .from('candidates')
        .select('*')
        .eq('id', id)
        .eq('recruiter_id', req.userId!)
        .single();

      if (fetchErr || !existing) {
        res.status(404).json({ error: 'Candidate not found.' });
        return;
      }

      const patch: Record<string, unknown> = {};
      if (parsed.data.name !== undefined) patch.name = parsed.data.name;
      if (parsed.data.email !== undefined) patch.email = parsed.data.email === '' ? null : parsed.data.email;
      if (parsed.data.phone !== undefined) patch.phone = parsed.data.phone;
      if (parsed.data.extracted_data !== undefined) patch.extracted_data = parsed.data.extracted_data;
      if (parsed.data.rejection_reason !== undefined) patch.rejection_reason = parsed.data.rejection_reason;

      const { data: updated, error: updateErr } = await supabase
        .from('candidates')
        .update(patch)
        .eq('id', id)
        .eq('recruiter_id', req.userId!)
        .select('*')
        .single();

      if (updateErr) {
        res.status(500).json({ error: formatDbErrorMessage(updateErr) });
        return;
      }

      await logAuditEvent(supabase, {
        recruiterId: req.userId!,
        action: 'candidate_updated',
        entityType: 'candidate',
        entityId: id,
        entityName: updated.name,
        details: { updated_fields: Object.keys(patch) },
      });

      res.json({ candidate: updated });
    } catch (err) {
      res.status(500).json({ error: formatDbErrorMessage(err) });
    }
  });

  // ============================================================
  // INTERVIEWS CRUD
  // ============================================================
  app.get('/api/interviews', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const supabase = getSupabaseAdmin();
      let query = supabase
        .from('interviews')
        .select('*')
        .eq('recruiter_id', req.userId!)
        .order('scheduled_at', { ascending: true });

      const jobId = typeof req.query.jobId === 'string' ? req.query.jobId : undefined;
      const candidateId = typeof req.query.candidateId === 'string' ? req.query.candidateId : undefined;
      const status = typeof req.query.status === 'string' ? req.query.status : undefined;

      if (jobId && uuidSchema.safeParse(jobId).success) query = query.eq('job_id', jobId);
      if (candidateId && uuidSchema.safeParse(candidateId).success) query = query.eq('candidate_id', candidateId);
      if (status && ['scheduled', 'completed', 'cancelled', 'no_show'].includes(status)) {
        query = query.eq('status', status);
      }

      const { data: rows, error } = await query;
      if (error) {
        res.status(500).json({ error: formatDbErrorMessage(error) });
        return;
      }

      const candidateIds = [...new Set((rows || []).map((r) => r.candidate_id))];
      const jobIds = [...new Set((rows || []).map((r) => r.job_id))];

      const [candsRes, jobsRes] = await Promise.all([
        candidateIds.length
          ? supabase.from('candidates').select('id, name').in('id', candidateIds).eq('recruiter_id', req.userId!)
          : Promise.resolve({ data: [] as Array<{ id: string; name: string }> }),
        jobIds.length
          ? supabase.from('jobs').select('id, title').in('id', jobIds).eq('recruiter_id', req.userId!)
          : Promise.resolve({ data: [] as Array<{ id: string; title: string }> }),
      ]);

      const candMap = new Map((candsRes.data || []).map((c) => [c.id, c.name]));
      const jobMap = new Map((jobsRes.data || []).map((j) => [j.id, j.title]));

      const interviews = (rows || []).map((r) => ({
        ...r,
        candidate_name: candMap.get(r.candidate_id) || 'Candidate',
        job_title: jobMap.get(r.job_id) || 'Job Opening',
      }));

      res.json({ interviews });
    } catch (err) {
      res.status(500).json({ error: formatDbErrorMessage(err) });
    }
  });

  app.post('/api/interviews', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const parsed = interviewCreateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid interview details.', details: parsed.error.flatten() });
        return;
      }
      const supabase = getSupabaseAdmin();

      // Verify candidate ownership
      const { data: cand, error: candErr } = await supabase
        .from('candidates')
        .select('id, name, job_id, current_stage')
        .eq('id', parsed.data.candidate_id)
        .eq('recruiter_id', req.userId!)
        .single();

      if (candErr || !cand) {
        res.status(404).json({ error: 'Candidate not found.' });
        return;
      }

      const { data: interview, error } = await supabase
        .from('interviews')
        .insert({
          recruiter_id: req.userId!,
          job_id: parsed.data.job_id,
          candidate_id: parsed.data.candidate_id,
          scheduled_at: parsed.data.scheduled_at,
          duration_minutes: parsed.data.duration_minutes,
          interview_type: parsed.data.interview_type,
          stage: parsed.data.stage,
          interviewer_name: parsed.data.interviewer_name || null,
          meeting_location: parsed.data.meeting_location || null,
          notes: parsed.data.notes || null,
          status: 'scheduled',
        })
        .select('*')
        .single();

      if (error || !interview) {
        res.status(500).json({ error: error ? formatDbErrorMessage(error) : 'Failed to schedule interview.' });
        return;
      }

      // Move candidate to Interview Scheduled if earlier in funnel
      if (['Uploaded', 'Analyzed', 'Shortlisted'].includes(cand.current_stage)) {
        await supabase
          .from('candidates')
          .update({ current_stage: 'Interview Scheduled' })
          .eq('id', cand.id)
          .eq('recruiter_id', req.userId!);
        await supabase.from('candidate_status_history').insert({
          candidate_id: cand.id,
          recruiter_id: req.userId!,
          previous_status: cand.current_stage,
          new_status: 'Interview Scheduled',
          notes: `Scheduled ${parsed.data.stage} (${parsed.data.interview_type})`,
        });
      }

      await logAuditEvent(supabase, {
        recruiterId: req.userId!,
        action: 'interview_scheduled',
        entityType: 'interview',
        entityId: interview.id,
        entityName: cand.name,
        details: { scheduled_at: parsed.data.scheduled_at, stage: parsed.data.stage },
      });
      await createNotification(supabase, {
        recruiterId: req.userId!,
        type: 'interview_reminder',
        title: `Interview scheduled: ${cand.name}`,
        message: `${parsed.data.stage} (${parsed.data.interview_type}) on ${new Date(parsed.data.scheduled_at).toLocaleString()}`,
        entityType: 'interview',
        entityId: interview.id,
      });

      res.status(201).json({ interview });
    } catch (err) {
      res.status(500).json({ error: formatDbErrorMessage(err) });
    }
  });

  app.put('/api/interviews/:id', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const id = req.params.id;
      if (!uuidSchema.safeParse(id).success) {
        res.status(400).json({ error: 'Invalid interview ID.' });
        return;
      }
      const parsed = interviewUpdateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid interview update payload.', details: parsed.error.flatten() });
        return;
      }
      const supabase = getSupabaseAdmin();
      const { data: updated, error } = await supabase
        .from('interviews')
        .update(parsed.data)
        .eq('id', id)
        .eq('recruiter_id', req.userId!)
        .select('*')
        .single();

      if (error || !updated) {
        res.status(404).json({ error: error ? formatDbErrorMessage(error) : 'Interview not found.' });
        return;
      }

      if (parsed.data.status === 'completed') {
        const { data: cand } = await supabase
          .from('candidates')
          .select('id, current_stage')
          .eq('id', updated.candidate_id)
          .eq('recruiter_id', req.userId!)
          .single();
        if (cand && cand.current_stage === 'Interview Scheduled') {
          await supabase
            .from('candidates')
            .update({ current_stage: 'Interview Completed' })
            .eq('id', cand.id)
            .eq('recruiter_id', req.userId!);
          await supabase.from('candidate_status_history').insert({
            candidate_id: cand.id,
            recruiter_id: req.userId!,
            previous_status: 'Interview Scheduled',
            new_status: 'Interview Completed',
            notes: `Interview completed${parsed.data.recommendation ? ` — ${parsed.data.recommendation}` : ''}`,
          });
        }
      }

      await logAuditEvent(supabase, {
        recruiterId: req.userId!,
        action: 'interview_updated',
        entityType: 'interview',
        entityId: id,
        details: { status: updated.status },
      });

      res.json({ interview: updated });
    } catch (err) {
      res.status(500).json({ error: formatDbErrorMessage(err) });
    }
  });

  app.delete('/api/interviews/:id', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const id = req.params.id;
      if (!uuidSchema.safeParse(id).success) {
        res.status(400).json({ error: 'Invalid interview ID.' });
        return;
      }
      const supabase = getSupabaseAdmin();
      const { error } = await supabase
        .from('interviews')
        .delete()
        .eq('id', id)
        .eq('recruiter_id', req.userId!);
      if (error) {
        res.status(500).json({ error: formatDbErrorMessage(error) });
        return;
      }
      await logAuditEvent(supabase, {
        recruiterId: req.userId!,
        action: 'interview_deleted',
        entityType: 'interview',
        entityId: id,
      });
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: formatDbErrorMessage(err) });
    }
  });

  // ============================================================
  // JOB TEMPLATES CRUD
  // ============================================================
  app.get('/api/job-templates', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const supabase = getSupabaseAdmin();
      const { data, error } = await supabase
        .from('job_templates')
        .select('*')
        .eq('recruiter_id', req.userId!)
        .order('updated_at', { ascending: false });
      if (error) {
        res.status(500).json({ error: formatDbErrorMessage(error) });
        return;
      }
      res.json({ templates: data || [] });
    } catch (err) {
      res.status(500).json({ error: formatDbErrorMessage(err) });
    }
  });

  app.post('/api/job-templates', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const parsed = jobTemplateCreateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid template data.', details: parsed.error.flatten() });
        return;
      }
      const supabase = getSupabaseAdmin();
      const { data, error } = await supabase
        .from('job_templates')
        .insert({ ...parsed.data, recruiter_id: req.userId! })
        .select('*')
        .single();
      if (error) {
        res.status(500).json({ error: formatDbErrorMessage(error) });
        return;
      }
      res.status(201).json({ template: data });
    } catch (err) {
      res.status(500).json({ error: formatDbErrorMessage(err) });
    }
  });

  app.delete('/api/job-templates/:id', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const id = req.params.id;
      if (!uuidSchema.safeParse(id).success) {
        res.status(400).json({ error: 'Invalid template ID.' });
        return;
      }
      const supabase = getSupabaseAdmin();
      const { error } = await supabase
        .from('job_templates')
        .delete()
        .eq('id', id)
        .eq('recruiter_id', req.userId!);
      if (error) {
        res.status(500).json({ error: formatDbErrorMessage(error) });
        return;
      }
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: formatDbErrorMessage(err) });
    }
  });

  // ============================================================
  // NOTIFICATIONS
  // ============================================================
  app.get('/api/notifications', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const supabase = getSupabaseAdmin();
      const { data, error } = await supabase
        .from('notifications')
        .select('*')
        .eq('recruiter_id', req.userId!)
        .order('created_at', { ascending: false })
        .limit(50);

      if (error) {
        res.json({ notifications: [], unread_count: 0, migration_pending: true });
        return;
      }
      const rows = data || [];
      res.json({
        notifications: rows,
        unread_count: rows.filter((n) => !n.is_read).length,
      });
    } catch {
      res.json({ notifications: [], unread_count: 0 });
    }
  });

  app.patch('/api/notifications/:id/read', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const id = req.params.id;
      if (!uuidSchema.safeParse(id).success) {
        res.status(400).json({ error: 'Invalid notification ID.' });
        return;
      }
      const supabase = getSupabaseAdmin();
      await supabase
        .from('notifications')
        .update({ is_read: true })
        .eq('id', id)
        .eq('recruiter_id', req.userId!);
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: formatDbErrorMessage(err) });
    }
  });

  app.post('/api/notifications/read-all', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const supabase = getSupabaseAdmin();
      await supabase
        .from('notifications')
        .update({ is_read: true })
        .eq('recruiter_id', req.userId!)
        .eq('is_read', false);
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: formatDbErrorMessage(err) });
    }
  });

  // ============================================================
  // AUDIT LOGS
  // ============================================================
  app.get('/api/audit-logs', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const supabase = getSupabaseAdmin();
      const limit = Math.min(200, Math.max(10, Number(req.query.limit) || 100));
      const { data, error } = await supabase
        .from('audit_logs')
        .select('*')
        .eq('recruiter_id', req.userId!)
        .order('created_at', { ascending: false })
        .limit(limit);

      if (error) {
        res.json({ logs: [], migration_pending: true });
        return;
      }
      res.json({ logs: data || [] });
    } catch {
      res.json({ logs: [] });
    }
  });

  // ============================================================
  // GLOBAL SEARCH
  // ============================================================
  app.get('/api/search', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const q = String(req.query.q || '').trim().toLowerCase();
      if (!q || q.length < 2) {
        res.json({ jobs: [], candidates: [] });
        return;
      }
      const supabase = getSupabaseAdmin();
      const [jobsRes, candsRes] = await Promise.all([
        supabase
          .from('jobs')
          .select('id, title, department, location, status, required_skills')
          .eq('recruiter_id', req.userId!)
          .limit(100),
        supabase
          .from('candidates')
          .select('id, name, email, job_id, current_stage, extracted_data')
          .eq('recruiter_id', req.userId!)
          .limit(200),
      ]);

      const jobs = (jobsRes.data || [])
        .filter(
          (j) =>
            j.title.toLowerCase().includes(q) ||
            (j.department || '').toLowerCase().includes(q) ||
            (j.location || '').toLowerCase().includes(q) ||
            (j.required_skills || []).some((s: string) => s.toLowerCase().includes(q))
        )
        .slice(0, 8);

      const jobTitleMap = new Map((jobsRes.data || []).map((j) => [j.id, j.title]));

      const candidates = (candsRes.data || [])
        .filter((c) => {
          const skills: string[] = [
            ...(c.extracted_data?.technical_skills || []),
            ...(c.extracted_data?.programming_languages || []),
            ...(c.extracted_data?.frameworks_and_tools || []),
          ];
          return (
            c.name.toLowerCase().includes(q) ||
            (c.email || '').toLowerCase().includes(q) ||
            (c.current_stage || '').toLowerCase().includes(q) ||
            skills.some((s) => s.toLowerCase().includes(q))
          );
        })
        .slice(0, 12)
        .map((c) => ({
          id: c.id,
          name: c.name,
          email: c.email,
          job_id: c.job_id,
          job_title: jobTitleMap.get(c.job_id) || 'Job Opening',
          current_stage: c.current_stage,
        }));

      res.json({ jobs, candidates });
    } catch (err) {
      res.status(500).json({ error: formatDbErrorMessage(err) });
    }
  });

  // ============================================================
  // ALL INTERVIEW QUESTION SETS & EMAIL DRAFTS (WORKSPACE VIEWS)
  // ============================================================
  app.get('/api/interview-question-sets', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const supabase = getSupabaseAdmin();
      const { data: rows, error } = await supabase
        .from('interview_question_sets')
        .select('*')
        .eq('recruiter_id', req.userId!)
        .order('created_at', { ascending: false })
        .limit(100);
      if (error) {
        res.status(500).json({ error: formatDbErrorMessage(error) });
        return;
      }
      const candIds = [...new Set((rows || []).map((r) => r.candidate_id))];
      const jobIds = [...new Set((rows || []).map((r) => r.job_id))];
      const [candsRes, jobsRes] = await Promise.all([
        candIds.length
          ? supabase.from('candidates').select('id, name').in('id', candIds).eq('recruiter_id', req.userId!)
          : Promise.resolve({ data: [] as Array<{ id: string; name: string }> }),
        jobIds.length
          ? supabase.from('jobs').select('id, title').in('id', jobIds).eq('recruiter_id', req.userId!)
          : Promise.resolve({ data: [] as Array<{ id: string; title: string }> }),
      ]);
      const candMap = new Map((candsRes.data || []).map((c) => [c.id, c.name]));
      const jobMap = new Map((jobsRes.data || []).map((j) => [j.id, j.title]));

      res.json({
        questionSets: (rows || []).map((r) => ({
          ...r,
          candidate_name: candMap.get(r.candidate_id) || 'Candidate',
          job_title: jobMap.get(r.job_id) || 'Job Opening',
        })),
      });
    } catch (err) {
      res.status(500).json({ error: formatDbErrorMessage(err) });
    }
  });

  app.put(
    '/api/candidates/:id/interview-questions/:setId',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const { id, setId } = req.params;
        if (!uuidSchema.safeParse(id).success || !uuidSchema.safeParse(setId).success) {
          res.status(400).json({ error: 'Invalid ID.' });
          return;
        }
        const questions = req.body?.questions;
        if (!Array.isArray(questions) || questions.length === 0) {
          res.status(400).json({ error: 'Provide a non-empty questions array.' });
          return;
        }
        const supabase = getSupabaseAdmin();
        const { data, error } = await supabase
          .from('interview_question_sets')
          .update({ questions })
          .eq('id', setId)
          .eq('candidate_id', id)
          .eq('recruiter_id', req.userId!)
          .select('*')
          .single();
        if (error || !data) {
          res.status(404).json({ error: error ? formatDbErrorMessage(error) : 'Question set not found.' });
          return;
        }
        res.json({ questionSet: data });
      } catch (err) {
        res.status(500).json({ error: formatDbErrorMessage(err) });
      }
    }
  );

  app.delete(
    '/api/candidates/:id/interview-questions/:setId',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const { id, setId } = req.params;
        if (!uuidSchema.safeParse(id).success || !uuidSchema.safeParse(setId).success) {
          res.status(400).json({ error: 'Invalid ID.' });
          return;
        }
        const supabase = getSupabaseAdmin();
        const { error } = await supabase
          .from('interview_question_sets')
          .delete()
          .eq('id', setId)
          .eq('candidate_id', id)
          .eq('recruiter_id', req.userId!);
        if (error) {
          res.status(500).json({ error: formatDbErrorMessage(error) });
          return;
        }
        res.json({ success: true });
      } catch (err) {
        res.status(500).json({ error: formatDbErrorMessage(err) });
      }
    }
  );

  app.get('/api/email-drafts', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const supabase = getSupabaseAdmin();
      const { data: rows, error } = await supabase
        .from('email_drafts')
        .select('*')
        .eq('recruiter_id', req.userId!)
        .order('updated_at', { ascending: false })
        .limit(200);
      if (error) {
        if (/relation .* does not exist|schema cache/i.test(error.message)) {
          res.json({ drafts: [], migrationRequired: true });
          return;
        }
        res.status(500).json({ error: formatDbErrorMessage(error) });
        return;
      }
      const candIds = [...new Set((rows || []).map((r) => r.candidate_id))];
      const jobIds = [...new Set((rows || []).map((r) => r.job_id))];
      const [candsRes, jobsRes] = await Promise.all([
        candIds.length
          ? supabase
              .from('candidates')
              .select('id, name, email, current_stage')
              .in('id', candIds)
              .eq('recruiter_id', req.userId!)
          : Promise.resolve({
              data: [] as Array<{
                id: string;
                name: string;
                email: string | null;
                current_stage: string | null;
              }>,
            }),
        jobIds.length
          ? supabase.from('jobs').select('id, title').in('id', jobIds).eq('recruiter_id', req.userId!)
          : Promise.resolve({ data: [] as Array<{ id: string; title: string }> }),
      ]);
      const candMap = new Map((candsRes.data || []).map((c) => [c.id, c]));
      const jobMap = new Map((jobsRes.data || []).map((j) => [j.id, j.title]));

      res.json({
        drafts: (rows || []).map((r) => {
          const cand = candMap.get(r.candidate_id);
          return {
            ...r,
            tone: r.tone || 'professional',
            optional_context: r.optional_context ?? null,
            status: 'draft' as const,
            version_history: Array.isArray(r.version_history) ? r.version_history : [],
            candidate_name: cand?.name || 'Candidate',
            candidate_email: cand?.email || null,
            candidate_stage: cand?.current_stage || null,
            job_title: jobMap.get(r.job_id) || 'Job Opening',
          };
        }),
        migrationRequired: false,
      });
    } catch (err) {
      res.status(500).json({ error: formatDbErrorMessage(err) });
    }
  });

  // ============================================================
  // ENHANCED AI GENERATORS (WORKSPACE LEVEL)
  // ============================================================
  app.post('/api/ai/regenerate-jd-section', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const schema = z.object({
        section: z.enum([
          'job_overview',
          'role_description',
          'responsibilities',
          'required_skills',
          'preferred_skills',
          'educational_requirements',
          'experience_requirements',
          'application_instructions',
        ]),
        currentContent: z.record(z.string(), z.unknown()),
        instruction: z.string().max(600).optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid section regeneration request.' });
        return;
      }
      const result = await regenerateJobPostingSection(
        parsed.data.section,
        parsed.data.currentContent as unknown as GeneratedJobPostingContent,
        parsed.data.instruction
      );
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to regenerate section.';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/ai/workspace-interview-questions', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const parsed = z
        .object({
          candidateId: z.string().uuid(),
          count: z.coerce.number().int().min(4).max(12).optional(),
          stageFocus: z.string().max(120).optional(),
          focusAreas: z.array(z.string().max(40)).optional(),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Provide a valid candidateId.' });
        return;
      }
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
      const [{ data: job }, { data: analysis }] = await Promise.all([
        supabase.from('jobs').select('*').eq('id', candidate.job_id).eq('recruiter_id', req.userId!).single(),
        supabase
          .from('candidate_analyses')
          .select('*')
          .eq('candidate_id', candidate.id)
          .eq('recruiter_id', req.userId!)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
      ]);
      if (!job) {
        res.status(404).json({ error: 'Associated job not found.' });
        return;
      }

      const questions = await generateInterviewQuestions(
        candidate as Candidate,
        job as Job,
        (analysis as CandidateAnalysis) || null,
        {
          count: parsed.data.count,
          stageFocus: parsed.data.stageFocus,
          focusAreas: parsed.data.focusAreas,
        }
      );

      const { data: saved } = await supabase
        .from('interview_question_sets')
        .insert({
          candidate_id: candidate.id,
          job_id: job.id,
          recruiter_id: req.userId!,
          questions,
        })
        .select('*')
        .single();

      res.json({ questions, questionSet: saved || null });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to generate questions.' });
    }
  });

  app.post('/api/ai/workspace-email-draft', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const parsed = z
        .object({
          candidateId: z.string().uuid(),
          type: emailDraftTypeEnum,
          tone: emailToneEnum.default('professional'),
          customNotes: z.string().max(1500).optional(),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Provide candidateId and a valid email template type.' });
        return;
      }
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
      const [{ data: job }, { data: analysis }, interviewRes] = await Promise.all([
        supabase.from('jobs').select('*').eq('id', candidate.job_id).eq('recruiter_id', req.userId!).single(),
        supabase
          .from('candidate_analyses')
          .select('*')
          .eq('candidate_id', candidate.id)
          .eq('recruiter_id', req.userId!)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
        supabase
          .from('interviews')
          .select('scheduled_at, duration_minutes, interview_type, stage, interviewer_name, meeting_location')
          .eq('candidate_id', candidate.id)
          .eq('recruiter_id', req.userId!)
          .eq('status', 'scheduled')
          .order('scheduled_at', { ascending: true })
          .limit(1)
          .maybeSingle(),
      ]);
      if (!job) {
        res.status(404).json({ error: 'Associated job not found.' });
        return;
      }

      const interviewContext: VerifiedInterviewContext | null =
        !interviewRes.error && interviewRes.data ? interviewRes.data : null;

      const draft = await generateEmailDraft(
        parsed.data.type,
        candidate as Candidate,
        job as Job,
        (analysis as CandidateAnalysis) || null,
        profile?.full_name || 'Hiring Team',
        parsed.data.tone,
        parsed.data.customNotes,
        interviewContext
      );

      const initialVersion: EmailDraftVersion[] = [
        {
          version: 1,
          subject: draft.subject,
          body: draft.body,
          tone: parsed.data.tone,
          optional_context: parsed.data.customNotes?.trim() || null,
          reason: 'Initial AI draft',
          saved_at: new Date().toISOString(),
        },
      ];

      let saved: Record<string, unknown> | null = null;
      let persistenceWarning: string | null = null;

      const primaryInsert = await supabase
        .from('email_drafts')
        .insert({
          candidate_id: candidate.id,
          job_id: job.id,
          recruiter_id: req.userId!,
          draft_type: parsed.data.type,
          tone: parsed.data.tone,
          optional_context: parsed.data.customNotes?.trim() || null,
          status: 'draft',
          version_history: initialVersion,
          subject: draft.subject,
          body: draft.body,
        })
        .select('*')
        .single();

      if (primaryInsert.error) {
        // Fallback for schemas that have not run migration 0004 yet
        const fallbackInsert = await supabase
          .from('email_drafts')
          .insert({
            candidate_id: candidate.id,
            job_id: job.id,
            recruiter_id: req.userId!,
            draft_type: parsed.data.type,
            subject: draft.subject,
            body: draft.body,
          })
          .select('*')
          .single();

        if (fallbackInsert.error) {
          persistenceWarning =
            'Draft generated, but could not be saved. Verify Supabase migrations 0002–0004 are applied.';
        } else {
          saved = fallbackInsert.data as Record<string, unknown>;
          persistenceWarning =
            'Draft saved using base columns. Run supabase/migrations/0004_communication_upgrade.sql to persist tone, context, and version history.';
        }
      } else {
        saved = primaryInsert.data as Record<string, unknown>;
      }

      if (saved) {
        void logAuditEvent(supabase, {
          recruiterId: req.userId!,
          action: 'email_draft_generated',
          entityType: 'email_draft',
          entityId: String(saved.id),
          entityName: `${candidate.name} — ${parsed.data.type}`,
          details: { tone: parsed.data.tone, job_id: job.id },
        });
      }

      const responseDraft = saved
        ? {
            ...saved,
            type: saved.draft_type,
            tone: (saved.tone as string) || parsed.data.tone,
            optional_context: (saved.optional_context as string) ?? parsed.data.customNotes?.trim() ?? null,
            status: 'draft' as const,
            version_history: Array.isArray(saved.version_history) ? saved.version_history : initialVersion,
            candidate_name: candidate.name,
            candidate_email: candidate.email || null,
            candidate_stage: candidate.current_stage || null,
            job_title: job.title,
          }
        : {
            ...draft,
            draft_type: parsed.data.type,
            candidate_id: candidate.id,
            job_id: job.id,
            candidate_name: candidate.name,
            candidate_email: candidate.email || null,
            candidate_stage: candidate.current_stage || null,
            job_title: job.title,
            optional_context: parsed.data.customNotes?.trim() || null,
            status: 'draft' as const,
            version_history: initialVersion,
          };

      res.json({
        draft: responseDraft,
        persisted: Boolean(saved),
        persistenceWarning,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to generate email draft.' });
    }
  });

  app.post('/api/ai/regenerate-email-draft', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const parsed = z
        .object({
          candidateId: z.string().uuid(),
          type: emailDraftTypeEnum,
          tone: emailToneEnum.default('professional'),
          target: z.enum(['full', 'subject', 'body']).default('full'),
          customNotes: z.string().max(1500).optional(),
          currentSubject: z.string().max(500).optional(),
          currentBody: z.string().max(12000).optional(),
        })
        .safeParse(req.body);

      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid regeneration request.' });
        return;
      }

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

      const [{ data: job }, { data: analysis }, interviewRes] = await Promise.all([
        supabase.from('jobs').select('*').eq('id', candidate.job_id).eq('recruiter_id', req.userId!).single(),
        supabase
          .from('candidate_analyses')
          .select('*')
          .eq('candidate_id', candidate.id)
          .eq('recruiter_id', req.userId!)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
        supabase
          .from('interviews')
          .select('scheduled_at, duration_minutes, interview_type, stage, interviewer_name, meeting_location')
          .eq('candidate_id', candidate.id)
          .eq('recruiter_id', req.userId!)
          .eq('status', 'scheduled')
          .order('scheduled_at', { ascending: true })
          .limit(1)
          .maybeSingle(),
      ]);

      if (!job) {
        res.status(404).json({ error: 'Associated job not found.' });
        return;
      }

      const interviewContext: VerifiedInterviewContext | null =
        !interviewRes.error && interviewRes.data ? interviewRes.data : null;

      const regenerated = await regenerateEmailDraftPart(
        parsed.data.target,
        parsed.data.type,
        candidate as Candidate,
        job as Job,
        (analysis as CandidateAnalysis) || null,
        profile?.full_name || 'Hiring Team',
        parsed.data.tone,
        {
          currentSubject: parsed.data.currentSubject,
          currentBody: parsed.data.currentBody,
          customNotes: parsed.data.customNotes,
          interviewContext,
        }
      );

      res.json({
        subject: regenerated.subject,
        body: regenerated.body,
        type: parsed.data.type,
        tone: parsed.data.tone,
        target: parsed.data.target,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to regenerate draft.' });
    }
  });

  // ============================================================
  // PLATFORM TRACKING ON JOB POSTINGS
  // ============================================================
  app.patch(
    '/api/job-postings/:id/platform-status',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const id = req.params.id;
        if (!uuidSchema.safeParse(id).success) {
          res.status(400).json({ error: 'Invalid posting ID.' });
          return;
        }
        const parsed = z
          .object({
            platformId: z.string().min(1).max(120),
            status: z.enum(['recommended', 'copied_ready', 'published_manual']),
            external_post_url: z.string().url().optional().nullable().or(z.literal('')),
            notes: z.string().max(400).optional().nullable(),
          })
          .safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: 'Invalid platform tracking update.' });
          return;
        }
        const supabase = getSupabaseAdmin();
        const { data: existing, error: fetchErr } = await supabase
          .from('job_postings')
          .select('*')
          .eq('id', id)
          .eq('recruiter_id', req.userId!)
          .single();
        if (fetchErr || !existing) {
          res.status(404).json({ error: 'Job posting not found.' });
          return;
        }

        const currentTracking = (existing.platform_tracking || {}) as Record<string, unknown>;
        currentTracking[parsed.data.platformId] = {
          status: parsed.data.status,
          updated_at: new Date().toISOString(),
          external_post_url: parsed.data.external_post_url || null,
          notes: parsed.data.notes || null,
        };

        const { data: updated, error: updErr } = await supabase
          .from('job_postings')
          .update({ platform_tracking: currentTracking })
          .eq('id', id)
          .eq('recruiter_id', req.userId!)
          .select('*')
          .single();

        if (updErr) {
          res.status(500).json({ error: formatDbErrorMessage(updErr) });
          return;
        }
        res.json({ jobPosting: updated });
      } catch (err) {
        res.status(500).json({ error: formatDbErrorMessage(err) });
      }
    }
  );

  // ============================================================
  // WORKSPACE DATA EXPORT (JSON)
  // ============================================================
  app.get('/api/export/workspace', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const supabase = getSupabaseAdmin();
      const [jobsRes, candsRes, analysesRes, notesRes] = await Promise.all([
        supabase.from('jobs').select('*').eq('recruiter_id', req.userId!),
        supabase.from('candidates').select('*').eq('recruiter_id', req.userId!),
        supabase.from('candidate_analyses').select('*').eq('recruiter_id', req.userId!),
        supabase.from('recruiter_notes').select('*').eq('recruiter_id', req.userId!),
      ]);

      res.json({
        exported_at: new Date().toISOString(),
        jobs: jobsRes.data || [],
        candidates: candsRes.data || [],
        analyses: analysesRes.data || [],
        notes: notesRes.data || [],
      });
    } catch (err) {
      res.status(500).json({ error: formatDbErrorMessage(err) });
    }
  });
}
