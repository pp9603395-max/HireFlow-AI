export type RecommendationLabel = 'Strong Fit' | 'Potential' | 'Skip';

export type RecruitmentStage =
  | 'Uploaded'
  | 'Analyzed'
  | 'Shortlisted'
  | 'Interview Scheduled'
  | 'Interview Completed'
  | 'Selected'
  | 'Rejected';

export const RECRUITMENT_STAGES: RecruitmentStage[] = [
  'Uploaded',
  'Analyzed',
  'Shortlisted',
  'Interview Scheduled',
  'Interview Completed',
  'Selected',
  'Rejected',
];

export function normalizeStage(stage: string | null | undefined): RecruitmentStage {
  if (!stage) return 'Uploaded';
  if (stage === 'Interview') return 'Interview Scheduled';
  if (stage === 'Declined') return 'Rejected';
  if ((RECRUITMENT_STAGES as string[]).includes(stage)) {
    return stage as RecruitmentStage;
  }
  return 'Uploaded';
}

export type ProcessingStatus =
  | 'uploaded'
  | 'extracting'
  | 'extracted'
  | 'analyzing'
  | 'analyzed'
  | 'failed';

export type JobStatus = 'draft' | 'open' | 'paused' | 'closed';

export interface ScoringWeights {
  skills: number;
  experience: number;
  projects: number;
  education: number;
  preferredSkills: number;
  certifications?: number;
}

export interface ScoreThresholds {
  strongFit: number;
  potential: number;
}

export const DEFAULT_SCORING_WEIGHTS: ScoringWeights = {
  skills: 35,
  experience: 25,
  projects: 15,
  education: 10,
  preferredSkills: 10,
  certifications: 5,
};

export const DEFAULT_SCORE_THRESHOLDS: ScoreThresholds = {
  strongFit: 80,
  potential: 60,
};

export interface NotificationPreferences {
  upload_complete: boolean;
  analysis_complete: boolean;
  processing_failures: boolean;
  interview_reminders: boolean;
  pending_actions: boolean;
}

export interface WorkspacePreferences {
  retention_days: number;
  compact_tables: boolean;
  default_pipeline_view: 'board' | 'table';
}

export interface Profile {
  id: string;
  full_name: string | null;
  email: string;
  company_name: string | null;
  job_title?: string | null;
  role?: string;
  default_scoring_weights: ScoringWeights;
  default_score_thresholds: ScoreThresholds;
  notification_preferences?: NotificationPreferences;
  workspace_preferences?: WorkspacePreferences;
  created_at: string;
  updated_at?: string;
}

export interface Job {
  id: string;
  recruiter_id: string;
  title: string;
  company_name: string | null;
  department: string | null;
  location: string | null;
  employment_type: string | null;
  experience_min: number;
  experience_max: number | null;
  description: string;
  responsibilities: string[];
  required_skills: string[];
  preferred_skills: string[];
  qualifications: string[];
  salary_info: string | null;
  benefits: string | null;
  hiring_instructions?: string | null;
  tags?: string[];
  scoring_weights: ScoringWeights;
  score_thresholds: ScoreThresholds;
  status: JobStatus;
  is_sample: boolean;
  candidate_count?: number;
  created_at: string;
  updated_at: string;
}

export interface ResumeBatch {
  id: string;
  recruiter_id: string;
  job_id: string;
  batch_name: string;
  total_files: number;
  processed_files: number;
  failed_files: number;
  status: 'pending' | 'processing' | 'completed' | 'partial_failure' | 'failed';
  is_sample: boolean;
  created_at: string;
  updated_at: string;
}

export interface ExtractedResumeData {
  name: string | null;
  email: string | null;
  phone: string | null;
  location: string | null;
  professional_summary: string | null;
  total_experience_years: number | null;
  technical_skills: string[];
  programming_languages: string[];
  frameworks_and_tools: string[];
  databases?: string[];
  github_url?: string | null;
  portfolio_url?: string | null;
  linkedin_url?: string | null;
  employment_history: Array<{
    role: string | null;
    company: string | null;
    duration: string | null;
    highlights: string[];
  }>;
  education: Array<{
    degree: string | null;
    institution: string | null;
    year: string | null;
  }>;
  projects: Array<{
    name: string | null;
    description: string | null;
    technologies: string[];
  }>;
  internships: Array<{
    role: string | null;
    company: string | null;
    duration: string | null;
    highlights: string[];
  }>;
  certifications: string[];
  achievements: string[];
}

export interface SkillEvidenceItem {
  skill: string;
  evidence: string | null;
  status?: 'matched' | 'partial' | 'missing' | 'unverified';
}

export interface AnalysisEvidence {
  overview: string;
  experience_summary: string;
  experience_years_detected: number | null;
  experience_alignment: 'exceeds' | 'meets' | 'partial' | 'below' | 'unspecified';
  relevant_projects: Array<{
    name: string;
    relevance: 'high' | 'medium' | 'low';
    reason: string;
  }>;
  education_alignment: 'exceeds' | 'meets' | 'partial' | 'missing_info' | 'not_met';
  education_notes: string;
  certifications_notes?: string;
  score_explanations: {
    skills: string;
    experience: string;
    projects: string;
    education: string;
    preferredSkills: string;
    certifications?: string;
  };
}

export interface CandidateAnalysis {
  id: string;
  candidate_id: string;
  job_id: string;
  recruiter_id: string;
  overall_score: number;
  skill_score: number;
  experience_score: number;
  project_score: number;
  education_score: number;
  preferred_skill_score: number;
  certification_score?: number;
  matched_skills: SkillEvidenceItem[];
  partial_matches: SkillEvidenceItem[];
  missing_skills: SkillEvidenceItem[];
  matched_preferred_skills: SkillEvidenceItem[];
  strengths: Array<{ title: string; evidence: string }>;
  gaps: Array<{ title: string; severity: 'critical' | 'moderate' | 'minor' | 'info'; detail: string }>;
  evidence: AnalysisEvidence;
  recommendation: RecommendationLabel;
  confidence_notes: string[];
  scoring_weights: ScoringWeights;
  analysis_version: string;
  created_at: string;
}

export interface CandidateStatusHistoryItem {
  id: string;
  candidate_id: string;
  recruiter_id: string;
  previous_status: string | null;
  new_status: RecruitmentStage;
  notes: string | null;
  created_at: string;
}

export interface RecruiterNote {
  id: string;
  candidate_id: string;
  recruiter_id: string;
  note: string;
  created_at: string;
}

export interface Candidate {
  id: string;
  recruiter_id: string;
  job_id: string;
  batch_id: string | null;
  name: string;
  email: string | null;
  phone: string | null;
  file_name: string;
  file_size: number | null;
  mime_type: string | null;
  file_hash: string | null;
  resume_storage_path: string | null;
  extracted_data: ExtractedResumeData | null;
  processing_status: ProcessingStatus;
  error_message: string | null;
  parsing_warnings?: string[];
  parsing_confidence?: 'high' | 'medium' | 'low';
  rejection_reason?: string | null;
  current_stage: RecruitmentStage;
  is_sample: boolean;
  created_at: string;
  updated_at: string;
  latest_analysis?: CandidateAnalysis | null;
  job_title?: string | null;
  latest_note?: RecruiterNote | null;
  recruiter_notes?: RecruiterNote[];
  status_history?: CandidateStatusHistoryItem[];
  interviews?: Interview[];
  signed_resume_url?: string | null;
}

export interface GeneratedJobPostingContent {
  professional_title: string;
  job_overview: string;
  role_description: string;
  responsibilities: string[];
  required_skills: string[];
  preferred_skills: string[];
  educational_requirements: string[];
  experience_requirements: string;
  salary_note: string | null;
  benefits: string[];
  application_instructions: string;
}

export type PlatformPostStatus = 'recommended' | 'copied_ready' | 'published_manual';

export interface PlatformTrackingEntry {
  status: PlatformPostStatus;
  updated_at: string;
  external_post_url?: string | null;
  notes?: string | null;
}

export interface RecruitmentPlatform {
  id: string;
  platform_name: string;
  official_url: string;
  posting_url: string;
  audience: string;
  supported_categories: string[];
  experience_levels: string[];
  geographic_coverage: string;
  advantages: string[];
  limitations: string[];
  verified_pricing: string | null;
  last_verified_at: string;
}

export interface PlatformRecommendation {
  platform_id: string;
  platform_name: string;
  suitability_rating: number;
  suitability_tier: 'Highly Recommended' | 'Good Fit' | 'Optional';
  match_reasons: string[];
  target_audience_fit: string;
  advantages: string[];
  limitations: string[];
  official_url: string;
  posting_url: string;
  verified_pricing: string | null;
  last_verified_at: string;
}

export interface JobPostingRecord {
  id: string;
  job_id: string;
  recruiter_id: string;
  posting_title?: string | null;
  version_number?: number;
  is_draft?: boolean;
  platform_tracking?: Record<string, PlatformTrackingEntry>;
  metadata?: {
    companyName?: string;
    department?: string;
    location?: string;
    employmentType?: string;
    experienceRange?: string;
    salary?: string;
    benefits?: string;
  };
  generated_content: GeneratedJobPostingContent;
  platform_recommendations: PlatformRecommendation[];
  created_at: string;
  updated_at: string;
}

export interface JobTemplate {
  id: string;
  recruiter_id: string;
  template_name: string;
  category: string | null;
  job_title: string;
  department: string | null;
  employment_type: string | null;
  experience_min: number;
  experience_max: number | null;
  description: string;
  responsibilities: string[];
  required_skills: string[];
  preferred_skills: string[];
  qualifications: string[];
  generated_content?: GeneratedJobPostingContent | null;
  created_at: string;
  updated_at: string;
}

export type InterviewStatus = 'scheduled' | 'completed' | 'cancelled' | 'no_show';
export type InterviewRecommendation = 'Strong Hire' | 'Hire' | 'Hold' | 'No Hire';

export interface Interview {
  id: string;
  recruiter_id: string;
  job_id: string;
  candidate_id: string;
  candidate_name?: string | null;
  job_title?: string | null;
  scheduled_at: string;
  duration_minutes: number;
  interview_type: string;
  stage: string;
  interviewer_name: string | null;
  meeting_location: string | null;
  status: InterviewStatus;
  notes: string | null;
  feedback: string | null;
  evaluation_rating: number | null;
  evaluation_criteria: Array<{ criterion: string; score: number; notes?: string }>;
  recommendation: InterviewRecommendation | null;
  created_at: string;
  updated_at: string;
}

export type NotificationType =
  | 'upload_complete'
  | 'analysis_complete'
  | 'processing_failure'
  | 'interview_reminder'
  | 'pending_action'
  | 'info';

export interface NotificationItem {
  id: string;
  recruiter_id: string;
  type: NotificationType;
  title: string;
  message: string;
  entity_type: string | null;
  entity_id: string | null;
  is_read: boolean;
  created_at: string;
}

export interface DashboardAnalytics {
  total_jobs: number;
  active_jobs?: number;
  paused_jobs?: number;
  closed_jobs?: number;
  draft_jobs?: number;
  total_resumes: number;
  analyzed_candidates: number;
  awaiting_review_count: number;
  strong_fit_count: number;
  potential_count: number;
  skip_count: number;
  shortlisted_count: number;
  interview_count: number;
  interview_completed_count?: number;
  selected_count: number;
  declined_count: number;
  rejected_count?: number;
  average_match_score: number;
  conversion_rates?: {
    screened_to_shortlisted: number;
    shortlisted_to_interview: number;
    interview_to_selected: number;
    overall_selection_rate: number;
  };
  score_distribution: Array<{ bucket: string; count: number }>;
  pipeline_distribution: Array<{ stage: RecruitmentStage; count: number }>;
  job_distribution?: Array<{
    job_id: string;
    job_title: string;
    status: JobStatus;
    total: number;
    shortlisted: number;
    selected: number;
  }>;
  upcoming_interviews?: Interview[];
  pending_actions?: Array<{
    id: string;
    kind: 'review' | 'failed' | 'feedback' | 'draft_job';
    title: string;
    subtitle: string;
    href: string;
  }>;
  recent_jobs?: Array<{
    id: string;
    title: string;
    department: string | null;
    status: JobStatus;
    candidate_count: number;
    created_at: string;
  }>;
  recent_candidates?: Array<{
    id: string;
    name: string;
    job_id: string;
    job_title: string;
    current_stage: RecruitmentStage;
    overall_score: number | null;
    recommendation: RecommendationLabel | null;
    created_at: string;
  }>;
}

export type QuestionDifficulty = 'Beginner' | 'Intermediate' | 'Advanced';

export type InterviewQuestionCategory =
  | 'Technical'
  | 'Programming'
  | 'Problem-Solving'
  | 'Project Deep-Dive'
  | 'Gap Verification'
  | 'Experience'
  | 'Behavioral'
  | 'Situational'
  | 'Communication'
  | 'Role-Specific';

export interface InterviewQuestion {
  category: InterviewQuestionCategory;
  difficulty: QuestionDifficulty;
  question: string;
  rationale: string;
  what_to_listen_for: string;
  evaluation_criteria?: string;
  follow_up_questions?: string[];
}

export interface InterviewQuestionSet {
  id: string;
  candidate_id: string;
  job_id: string;
  recruiter_id: string;
  set_title?: string | null;
  stage_focus?: string | null;
  candidate_name?: string | null;
  job_title?: string | null;
  questions: InterviewQuestion[];
  created_at: string;
  updated_at: string;
}

export type EmailDraftType =
  | 'outreach'
  | 'shortlist_confirmation'
  | 'interview_invitation'
  | 'interview_reminder'
  | 'follow_up'
  | 'selection'
  | 'offer'
  | 'rejection';

export const EMAIL_DRAFT_TYPE_LABELS: Record<EmailDraftType, string> = {
  interview_invitation: 'Interview Invitation',
  shortlist_confirmation: 'Shortlisting Notification',
  outreach: 'Initial Candidate Outreach',
  follow_up: 'Follow-up Email',
  interview_reminder: 'Interview Reminder',
  rejection: 'Rejection Email',
  selection: 'Selection Notification',
  offer: 'Offer-related Communication',
};

export const EMAIL_DRAFT_TYPE_ORDER: EmailDraftType[] = [
  'interview_invitation',
  'shortlist_confirmation',
  'outreach',
  'follow_up',
  'interview_reminder',
  'rejection',
  'selection',
  'offer',
];

export type EmailTone =
  | 'professional'
  | 'friendly'
  | 'formal'
  | 'concise'
  | 'warm'
  | 'executive';

export const PRIMARY_EMAIL_TONES: EmailTone[] = [
  'professional',
  'friendly',
  'formal',
  'concise',
  'warm',
];

export const EMAIL_TONE_LABELS: Record<EmailTone, string> = {
  professional: 'Professional',
  friendly: 'Friendly',
  formal: 'Formal',
  concise: 'Concise',
  warm: 'Warm and Encouraging',
  executive: 'Executive',
};

export interface EmailDraftVersion {
  version: number;
  subject: string;
  body: string;
  tone?: EmailTone;
  optional_context?: string | null;
  reason: string;
  saved_at: string;
}

export interface EmailDraft {
  id?: string;
  subject: string;
  body: string;
  type: EmailDraftType;
  tone?: EmailTone;
  optional_context?: string | null;
  status?: 'draft';
  version_history?: EmailDraftVersion[];
  created_at?: string;
  updated_at?: string;
}

export interface EmailDraftRecord {
  id: string;
  candidate_id: string;
  job_id: string;
  recruiter_id: string;
  candidate_name?: string | null;
  candidate_email?: string | null;
  candidate_stage?: RecruitmentStage | null;
  job_title?: string | null;
  draft_type: EmailDraftType;
  tone?: EmailTone;
  optional_context?: string | null;
  status?: 'draft';
  version_history?: EmailDraftVersion[];
  subject: string;
  body: string;
  created_at: string;
  updated_at: string;
}

export interface BackendConfigStatus {
  supabaseConfigured: boolean;
  geminiConfigured: boolean;
  missingVars: string[];
}

export type GmailConnectionStatus =
  | 'connected'
  | 'disconnected'
  | 'expired'
  | 'revoked'
  | 'error';

export interface GmailIntegrationStatus {
  configured: boolean;
  missingVars: string[];
  redirectUri: string;
  encryptionKeyConfigured: boolean;
  connected: boolean;
  provider: 'gmail';
  connected_email: string | null;
  connection_status: GmailConnectionStatus;
  token_expires_at: string | null;
  last_error: string | null;
  updated_at: string | null;
  migrationRequired?: boolean;
}

export type EmailSendStatus = 'pending' | 'sending' | 'sent' | 'failed';

export interface EmailSendLog {
  id: string;
  recruiter_id: string;
  candidate_id: string | null;
  job_id: string | null;
  email_draft_id: string | null;
  draft_type: EmailDraftType | string | null;
  candidate_name?: string | null;
  job_title?: string | null;
  recipient_email: string;
  sender_email: string;
  subject: string;
  body_snapshot?: string | null;
  provider: 'gmail';
  provider_message_id: string | null;
  send_status: EmailSendStatus;
  error_message: string | null;
  sent_at: string | null;
  created_at: string;
}

