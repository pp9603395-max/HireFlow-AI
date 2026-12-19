# HireFlow AI — AI-Powered HR Recruiter Agent

HireFlow AI is a full-stack B2B SaaS recruiter workspace built with **React + TypeScript + Vite + Tailwind CSS**, **Node.js + Express**, **Supabase** (PostgreSQL, Auth, Storage, Row Level Security), and the **Google Gemini API** (server-side only).

## Core Workflow

1. **Bulk Resume Upload & Extraction** — Drag-and-drop multiple PDF and DOCX resumes (validated by extension, MIME type, file size, and magic bytes) into a private Supabase Storage bucket with SHA-256 duplicate detection and real text extraction (`pdf-parse` and `mammoth`).
2. **JD-Based AI Analysis** — The backend passes untrusted resume text through strict prompt-injection delimiters to Google Gemini to extract structured candidate data and evidence-backed matches against the selected Job Description.
3. **Transparent Deterministic Scoring** — Category scores and overall match score are computed deterministically by the server-side scoring engine (`server/scoring.ts`) from structured evidence (default weights: Required Skills 35%, Relevant Experience 25%, Projects 20%, Education & Certifications 10%, Preferred Skills 10%). Recruiter-configurable weights trigger automatic recalculation.
4. **Candidate Ranking & Comparison** — Interactive Recharts horizontal bar chart, filter controls (`All Candidates`, `Strong Fit`, `Potential`, `Skip`, `Shortlisted`), sortable table, animated slide-over candidate drawer, and side-by-side comparison for 2–4 candidates.
5. **JD → Job Post & Platform Recommendations** — 50/50 split-pane job posting generator (edit, copy, PDF download, Save as Job Opening) paired with a verified Supabase recruitment platform catalog (LinkedIn, Naukri, Indeed, Internshala, Wellfound, Foundit, Glassdoor).
6. **Shortlist & Actions + Analytics** — Stage pipeline (`Uploaded → Analyzed → Shortlisted → Interview → Selected / Declined`), persistent notes, status history, interview question generation, editable outreach/rejection drafts, and live Recharts analytics.

## Backend Architecture (Supabase Only)

All application persistence, authentication, and file storage run exclusively on **Supabase**:

- **Supabase Auth**: Email/password registration, sign-in, sign-out, password reset, and JWT verification on every protected Express route.
- **Supabase PostgreSQL**: Normalized relational schema with foreign keys, indexes, `updated_at` triggers, and strict Row Level Security (RLS) scoped to `auth.uid()`.
- **Supabase Storage**: Private `resumes` bucket with per-recruiter folder isolation (`{auth.uid()}/{job_id}/...`) and short-lived signed URLs for viewing originals.
- **No Firebase or alternative databases** are used anywhere in the project.

## Environment Variables

Configure these in `.env` (or your host's Settings / Secrets panel). See `.env.example` for the template.

### Frontend (public browser keys)
- `VITE_SUPABASE_URL` — Your Supabase project URL
- `VITE_SUPABASE_ANON_KEY` — Your Supabase public anon key

### Backend (server-only secrets — never expose to the browser)
- `SUPABASE_URL` — Your Supabase project URL
- `SUPABASE_SERVICE_ROLE_KEY` — Your Supabase service-role key (used only in `server/`)
- `GEMINI_API_KEY` — Google Gemini API key (used only in `server/gemini.ts`)
- `PORT` — Server port (defaults to `3000`)
- `APP_URL` — Deployed application origin for CORS (optional in local dev)

## Supabase Setup

1. Create a Supabase project at [supabase.com](https://supabase.com).
2. Open the **SQL Editor** in your Supabase dashboard and run the complete migration script at:
   ```
   supabase/migrations/0001_initial_schema.sql
   ```
   This creates all tables (`profiles`, `jobs`, `resume_batches`, `candidates`, `candidate_analyses`, `candidate_status_history`, `recruiter_notes`, `job_postings`, `recruitment_platforms`), triggers, indexes, RLS policies, seeds the 7 verified recruitment platforms, and provisions the private `resumes` Storage bucket with RLS policies.
3. Under **Authentication → URL Configuration**, add your local (`http://localhost:3000/auth`) and deployed redirect URLs so password resets work cleanly.
4. Set the environment variables listed above.

## Local Development

```bash
npm install
npm run dev
```

The Express server mounts Vite middleware in development and serves the built SPA from `dist/` in production on port `3000`.

## Demo Workflow (`Load Sample Resumes`)

1. Register and sign in with a recruiter account.
2. Click **Load Sample Resumes** in the left sidebar. This creates a clearly labeled sample Job Opening and generates 4 real PDF resumes that run through the exact same validation, private Storage upload, and `pdf-parse` extraction pipeline.
3. Click **Analyze Resumes** to run Gemini extraction, evidence evaluation, and deterministic weighted scoring.
4. Inspect the Recharts ranking chart, open any candidate drawer, compare 2–4 candidates, generate interview questions or editable email drafts, test **JD → Job Post** + **Recommend Platforms**, and move candidates through **Shortlist & Actions**.
