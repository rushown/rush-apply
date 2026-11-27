export interface Experience {
  company: string;
  role: string;
  location?: string;
  start: string;
  end?: string;
  bullets: string[];
}
export interface Education { school: string; degree: string; field?: string; year: string; }
export interface Project { name: string; url?: string; description: string; }

/** A complete render-ready CV. The base profile and every tailored CV share this shape. */
export interface CV {
  fullName: string;
  email: string;
  title: string;
  phone: string;
  location: string;
  linkedin: string;
  github: string;
  portfolio: string;
  summary: string;
  skills: string[];
  experience: Experience[];
  education: Education[];
  certifications: string[];
  projects: Project[];
}

export interface User extends CV {
  id: string;
  createdAt?: string;
  /** What's still missing before the user can prepare applications */
  gaps?: string[];
}

export interface Job {
  id: string;
  title: string;
  company: string;
  location: string;
  description?: string;
  url: string;
  applyUrl?: string;
  source: string;
  salaryMin?: number | null;
  salaryMax?: number | null;
  salaryCurrency?: string;
  tags: string[] | string;
  isRemote: boolean;
  scrapedAt: string;
  postedAt?: string;
  postedAgo?: string;
  jobType?: string;
  experienceLevel?: string;
}

export type ApplicationStatus =
  | 'draft' | 'pending' | 'applied' | 'interviewing' | 'offer' | 'rejected' | 'withdrawn' | 'failed';

export const STATUS_OPTIONS: { value: ApplicationStatus; label: string }[] = [
  { value: 'draft', label: 'Draft' },
  { value: 'applied', label: 'Applied' },
  { value: 'interviewing', label: 'Interviewing' },
  { value: 'offer', label: 'Offer' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'withdrawn', label: 'Withdrawn' },
];

export interface Application {
  id: string;
  jobId: string;
  status: ApplicationStatus;
  notes: string;
  matchScore: number | null;
  matchedKeywords: string[];
  missingKeywords: string[];
  aiGenerated: boolean;
  appliedAt: string;
  submittedAt: string | null;
  updatedAt: string;
  title: string;
  company: string;
  url: string;
  applyUrl: string;
  location: string;
  source: string;
}

/** Full package returned by /api/applications/:id and /prepare */
export interface ApplicationPackage extends Application {
  coverLetter: string;
  cv: CV | null;
  legacyResume?: string;
  job: { id: string; title: string; company: string; url: string; applyUrl: string; location: string; source: string; description: string };
}

export interface JobsResponse {
  jobs: Job[];
  total: number;
  page: number;
  pages: number;
}

// ─── Autopilot ────────────────────────────────────────────────────────────────

export interface AutopilotOptions {
  limit: number;                      // 0 = all eligible (server caps it)
  minMatch: number;
  roles: 'tech' | 'all' | string[];
  refreshJobs: boolean;
  replaceDrafts: boolean;
}

export interface AutopilotLogEntry {
  title: string; company: string; ok: boolean; seconds: number; note?: string; applicationId?: string;
}

export type AutopilotRunStatus = 'running' | 'done' | 'cancelled' | 'failed' | 'interrupted';

export interface AutopilotRun {
  id: string; status: AutopilotRunStatus; stage: string; options: Partial<AutopilotOptions>;
  total: number; done: number; failed: number; fallbacks: number; skipped: number;
  currentJob: string | null; log: AutopilotLogEntry[]; error: string | null;
  startedAt: string; finishedAt: string | null;
}

export interface AutopilotStatus {
  available: boolean;
  reason: string | null;
  llm: { installed: boolean; running: boolean; model: string | null; url: string; managed: boolean } | null;
  maxJobs: number;
  run: AutopilotRun | null;
  documents: { kind: DocumentKind; filename: string }[];
  busy: boolean;
  history: AutopilotRun[];
}

// ─── Uploaded documents ───────────────────────────────────────────────────────

export type DocumentKind = 'cv' | 'cover_letter';

export interface UserDocument {
  kind: DocumentKind; filename: string; mime: string; size: number; uploadedAt: string; textLength: number;
}
