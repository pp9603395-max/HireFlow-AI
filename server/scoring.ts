import {
  DEFAULT_SCORING_WEIGHTS,
  DEFAULT_SCORE_THRESHOLDS,
  type AnalysisEvidence,
  type RecommendationLabel,
  type ScoreThresholds,
  type ScoringWeights,
  type SkillEvidenceItem,
} from '../src/types/index.js';

export const ANALYSIS_VERSION = '2.0.0';

export interface StructuredEvidenceInput {
  overview: string;
  matched_skills: SkillEvidenceItem[];
  partial_matches: SkillEvidenceItem[];
  missing_skills: SkillEvidenceItem[];
  matched_preferred_skills: SkillEvidenceItem[];
  experience_years_detected: number | null;
  experience_alignment: 'exceeds' | 'meets' | 'partial' | 'below' | 'unspecified';
  experience_summary: string;
  relevant_projects: Array<{
    name: string;
    relevance: 'high' | 'medium' | 'low';
    reason: string;
  }>;
  education_alignment: 'exceeds' | 'meets' | 'partial' | 'missing_info' | 'not_met';
  education_notes: string;
  certifications_found?: string[];
  certifications_relevance?: 'high' | 'medium' | 'low' | 'none';
  certifications_notes?: string;
  strengths: Array<{ title: string; evidence: string }>;
  gaps: Array<{ title: string; severity: 'critical' | 'moderate' | 'minor' | 'info'; detail: string }>;
  verification_warnings: string[];
}

export interface JobScoringContext {
  required_skills: string[];
  preferred_skills: string[];
  experience_min: number;
  experience_max: number | null;
  qualifications: string[];
  scoring_weights?: ScoringWeights | null;
  score_thresholds?: ScoreThresholds | null;
}

export interface ComputedScores {
  overall_score: number;
  skill_score: number;
  experience_score: number;
  project_score: number;
  education_score: number;
  preferred_skill_score: number;
  certification_score: number;
  recommendation: RecommendationLabel;
  normalized_weights: ScoringWeights;
  evidence: AnalysisEvidence;
  analysis_version: string;
}

function clamp(val: number, min = 0, max = 100): number {
  return Math.max(min, Math.min(max, Math.round(val * 100) / 100));
}

export function normalizeWeights(weights?: ScoringWeights | null): ScoringWeights {
  const hasCertWeight = weights && typeof weights.certifications === 'number';
  const base: Required<ScoringWeights> = {
    skills: Number(weights?.skills ?? DEFAULT_SCORING_WEIGHTS.skills),
    experience: Number(weights?.experience ?? DEFAULT_SCORING_WEIGHTS.experience),
    projects: Number(weights?.projects ?? DEFAULT_SCORING_WEIGHTS.projects),
    education: Number(weights?.education ?? DEFAULT_SCORING_WEIGHTS.education),
    preferredSkills: Number(weights?.preferredSkills ?? DEFAULT_SCORING_WEIGHTS.preferredSkills),
    certifications: hasCertWeight
      ? Number(weights.certifications)
      : weights
      ? 0 // preserve legacy 5-weight configs cleanly
      : Number(DEFAULT_SCORING_WEIGHTS.certifications ?? 5),
  };

  const values = Object.values(base);
  if (values.some((v) => !Number.isFinite(v) || v < 0)) {
    return { ...DEFAULT_SCORING_WEIGHTS };
  }

  const sum = values.reduce((a, b) => a + b, 0);
  if (sum <= 0) {
    return { ...DEFAULT_SCORING_WEIGHTS };
  }

  return {
    skills: Math.round((base.skills / sum) * 10000) / 100,
    experience: Math.round((base.experience / sum) * 10000) / 100,
    projects: Math.round((base.projects / sum) * 10000) / 100,
    education: Math.round((base.education / sum) * 10000) / 100,
    preferredSkills: Math.round((base.preferredSkills / sum) * 10000) / 100,
    certifications: Math.round((base.certifications / sum) * 10000) / 100,
  };
}

export function normalizeThresholds(thresholds?: ScoreThresholds | null): ScoreThresholds {
  const strongFit = Number(thresholds?.strongFit ?? DEFAULT_SCORE_THRESHOLDS.strongFit);
  const potential = Number(thresholds?.potential ?? DEFAULT_SCORE_THRESHOLDS.potential);

  if (!Number.isFinite(strongFit) || !Number.isFinite(potential) || strongFit <= potential) {
    return { ...DEFAULT_SCORE_THRESHOLDS };
  }
  return {
    strongFit: Math.max(50, Math.min(99, strongFit)),
    potential: Math.max(10, Math.min(strongFit - 5, potential)),
  };
}

/**
 * Deterministic scoring engine: computes every sub-score and overall weighted score
 * strictly from structured evidence returned by Gemini. Never accepts arbitrary AI scores.
 */
export function computeCandidateScores(
  evidenceInput: StructuredEvidenceInput,
  job: JobScoringContext
): ComputedScores {
  const weights = normalizeWeights(job.scoring_weights);
  const thresholds = normalizeThresholds(job.score_thresholds);

  // 1. Required Skills Alignment (default 35%)
  const matchedCount = evidenceInput.matched_skills.length;
  const partialCount = evidenceInput.partial_matches.length;
  const missingCount = evidenceInput.missing_skills.length;
  const declaredRequiredCount = job.required_skills.length;
  const denominatorSkills =
    declaredRequiredCount > 0
      ? declaredRequiredCount
      : Math.max(1, matchedCount + partialCount + missingCount);

  let skillScore: number;
  let skillExplanation: string;
  if (declaredRequiredCount === 0 && matchedCount === 0 && partialCount === 0 && missingCount === 0) {
    skillScore = 50;
    skillExplanation = 'No required skills were specified on the job opening; neutral baseline applied.';
  } else {
    const rawRatio = (matchedCount + partialCount * 0.5) / denominatorSkills;
    skillScore = clamp(rawRatio * 100);
    skillExplanation = `${matchedCount} matched, ${partialCount} partial, and ${missingCount} missing out of ${denominatorSkills} required skills.`;
  }

  // 2. Relevant Experience (default 25%)
  const detectedYears = evidenceInput.experience_years_detected;
  const minYears = Math.max(0, job.experience_min || 0);
  let experienceScore: number;
  let experienceExplanation: string;

  if (evidenceInput.experience_alignment === 'unspecified' || detectedYears === null) {
    experienceScore = minYears === 0 ? 75 : 40;
    experienceExplanation =
      minYears === 0
        ? 'Role allows entry-level/fresher candidates; exact years not specified in resume.'
        : 'Experience duration could not be verified from the resume text (missing information, not confirmed disqualification).';
  } else if (minYears === 0) {
    const byAlignment: Record<string, number> = {
      exceeds: 95,
      meets: 88,
      partial: 68,
      below: 45,
    };
    experienceScore = byAlignment[evidenceInput.experience_alignment] ?? 75;
    experienceExplanation = `Detected ~${detectedYears} year(s) of relevant experience for an entry-level role (${evidenceInput.experience_alignment}).`;
  } else {
    const ratio = detectedYears / minYears;
    if (evidenceInput.experience_alignment === 'exceeds' || ratio >= 1.15) {
      experienceScore = clamp(92 + Math.min(8, (ratio - 1) * 10));
    } else if (evidenceInput.experience_alignment === 'meets' || ratio >= 0.9) {
      experienceScore = clamp(82 + Math.min(10, ratio * 6));
    } else if (evidenceInput.experience_alignment === 'partial' || ratio >= 0.55) {
      experienceScore = clamp(50 + ratio * 35);
    } else {
      experienceScore = clamp(Math.max(15, ratio * 60));
    }
    const rangeLabel = job.experience_max ? `${minYears}–${job.experience_max}` : `${minYears}+`;
    experienceExplanation = `Detected ~${detectedYears} year(s) of relevant experience against a ${rangeLabel} year requirement (${evidenceInput.experience_alignment}).`;
  }

  // 3. Project Relevance (default 15%)
  const highProjects = evidenceInput.relevant_projects.filter((p) => p.relevance === 'high').length;
  const mediumProjects = evidenceInput.relevant_projects.filter((p) => p.relevance === 'medium').length;
  const lowProjects = evidenceInput.relevant_projects.filter((p) => p.relevance === 'low').length;

  let projectScore: number;
  let projectExplanation: string;
  if (evidenceInput.relevant_projects.length === 0) {
    projectScore = 30;
    projectExplanation = 'No clearly relevant projects were identified in the resume text.';
  } else {
    const points = Math.min(100, highProjects * 42 + mediumProjects * 22 + lowProjects * 8);
    projectScore = clamp(points);
    projectExplanation = `${highProjects} high-relevance, ${mediumProjects} medium-relevance, and ${lowProjects} low-relevance project(s) identified.`;
  }

  // 4. Education and Qualifications (default 10%)
  const eduMap: Record<StructuredEvidenceInput['education_alignment'], { score: number; label: string }> = {
    exceeds: { score: 100, label: 'Exceeds stated education or qualification expectations.' },
    meets: { score: 85, label: 'Meets stated education and qualification criteria.' },
    partial: { score: 62, label: 'Partially aligns with stated qualifications; adjacent degree found.' },
    missing_info: { score: 45, label: 'Education details were not clearly specified in the resume (missing information).' },
    not_met: { score: 25, label: 'Stated educational qualifications appear unmet based on resume evidence.' },
  };
  const eduResult = eduMap[evidenceInput.education_alignment] ?? eduMap.missing_info;
  const educationScore = eduResult.score;
  const educationExplanation = evidenceInput.education_notes
    ? `${eduResult.label} ${evidenceInput.education_notes}`
    : eduResult.label;

  // 5. Preferred Skills (default 10%)
  const totalPreferred = job.preferred_skills.length;
  const matchedPreferredCount = evidenceInput.matched_preferred_skills.length;
  let preferredSkillScore: number;
  let preferredExplanation: string;

  if (totalPreferred === 0) {
    preferredSkillScore = 70;
    preferredExplanation = 'No preferred skills were specified on this job opening; neutral baseline applied.';
  } else {
    preferredSkillScore = clamp((matchedPreferredCount / totalPreferred) * 100);
    preferredExplanation = `${matchedPreferredCount} of ${totalPreferred} preferred skill(s) supported by resume evidence.`;
  }

  // 6. Certifications (default 5%)
  const certCount = evidenceInput.certifications_found?.length ?? 0;
  const certRel = evidenceInput.certifications_relevance ?? (certCount > 0 ? 'medium' : 'none');
  let certificationScore: number;
  let certificationExplanation: string;
  if (certRel === 'high') {
    certificationScore = 100;
    certificationExplanation = `${certCount} highly relevant certification(s) verified in resume.`;
  } else if (certRel === 'medium') {
    certificationScore = 78;
    certificationExplanation = `${certCount} moderately relevant certification(s) listed in resume.`;
  } else if (certRel === 'low') {
    certificationScore = 58;
    certificationExplanation = `${certCount} certification(s) listed, limited direct overlap with role requirements.`;
  } else {
    certificationScore = 50;
    certificationExplanation = 'No certifications detected in resume (neutral baseline applied).';
  }
  if (evidenceInput.certifications_notes) {
    certificationExplanation = `${certificationExplanation} ${evidenceInput.certifications_notes}`;
  }

  // Weighted Overall Score
  const certWeight = weights.certifications ?? 0;
  const weightSum =
    weights.skills +
    weights.experience +
    weights.projects +
    weights.education +
    weights.preferredSkills +
    certWeight;

  const overallScore = clamp(
    (skillScore * weights.skills +
      experienceScore * weights.experience +
      projectScore * weights.projects +
      educationScore * weights.education +
      preferredSkillScore * weights.preferredSkills +
      certificationScore * certWeight) /
      (weightSum || 100)
  );

  let recommendation: RecommendationLabel = 'Skip';
  if (overallScore >= thresholds.strongFit) {
    recommendation = 'Strong Fit';
  } else if (overallScore >= thresholds.potential) {
    recommendation = 'Potential';
  }

  return {
    overall_score: overallScore,
    skill_score: skillScore,
    experience_score: experienceScore,
    project_score: projectScore,
    education_score: educationScore,
    preferred_skill_score: preferredSkillScore,
    certification_score: certificationScore,
    recommendation,
    normalized_weights: weights,
    analysis_version: ANALYSIS_VERSION,
    evidence: {
      overview: evidenceInput.overview,
      experience_summary: evidenceInput.experience_summary,
      experience_years_detected: detectedYears,
      experience_alignment: evidenceInput.experience_alignment,
      relevant_projects: evidenceInput.relevant_projects,
      education_alignment: evidenceInput.education_alignment,
      education_notes: evidenceInput.education_notes,
      certifications_notes: evidenceInput.certifications_notes || certificationExplanation,
      score_explanations: {
        skills: skillExplanation,
        experience: experienceExplanation,
        projects: projectExplanation,
        education: educationExplanation,
        preferredSkills: preferredExplanation,
        certifications: certificationExplanation,
      },
    },
  };
}
