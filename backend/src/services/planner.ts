/**
 * planner.ts — choose which feed jobs to prepare applications for.
 * Shared by the CLI autopilot (/api/internal) and the web autopilot (/api/autopilot).
 */
import { dbAll } from '../db/database';
import { matchProfileToJob, Profile } from './ai';

export const FEED_CAP = Number(process.env.JOB_FEED_CAP) || 500;
export const OPEN_STATUSES = ['draft', 'pending'];

/** Interns, web/software developers and other tech roles. */
export const TECH_ROLES = [
  'intern', 'internship', 'trainee', 'graduate', 'new grad', 'junior', 'developer', 'engineer', 'engineering',
  'software', 'web', 'frontend', 'front-end', 'front end', 'backend', 'back-end', 'back end', 'full stack',
  'full-stack', 'fullstack', 'devops', 'sre', 'programmer', 'coder', 'data', 'machine learning', 'ml', 'ai',
  'cloud', 'qa', 'test', 'tester', 'security', 'it', 'sysadmin', 'systems', 'platform', 'infrastructure',
  'mobile', 'ios', 'android', 'react', 'node', 'javascript', 'typescript', 'python', 'java', 'golang', 'php',
  'ruby', 'ux', 'ui', 'technical', 'tech', 'entwickler', 'softwareentwicklung',
];
/** Titles that match a tech keyword but aren't hands-on tech roles. */
export const TECH_EXCLUDE = [
  'founder', 'founders', 'partnership', 'media', 'mechanical', 'plumbing', 'civil', 'fire protection', 'sales',
  'account', 'accounts', 'director', 'vp', 'vice president', 'head of', 'chief', 'counsel', 'counselor', 'nurse',
  'marketing', 'recruiter', 'recruiting', 'partner', 'community', 'customer success', 'client success', 'legal',
  'finance', 'accounting', 'hr', 'sdr', 'bdr', 'business development', 'solutions consultant',
];

export interface PlanOptions {
  limit: number;        // 0 = every eligible job
  minMatch: number;     // 0 = include jobs with no recognisable skills
  only?: string[];      // title keywords / experience levels; ['tech'] = TECH_ROLES preset
  exclude?: string[];   // title keywords; defaults to TECH_EXCLUDE with the tech preset
}
export interface PlannedJob { id: string; title: string; company: string; match: number | null; alreadyPrepared: boolean; }

const clean = (list: string[] = []) => list.map(k => String(k).toLowerCase().trim()).filter(Boolean);
const wordRe = (list: string[]) => list.length
  ? new RegExp(`(^|[^a-z0-9])(${list.map(k => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})($|[^a-z0-9])`, 'i')
  : null;

export async function planJobs(userId: string, profile: Profile, opts: PlanOptions):
  Promise<{ feed: number; eligible: number; jobs: PlannedJob[] }> {
  let only = clean(opts.only);
  let exclude = clean(opts.exclude);
  if (only.length === 1 && only[0] === 'tech') {
    only = TECH_ROLES;
    if (!exclude.length) exclude = TECH_EXCLUDE;
  }
  const onlyRe = wordRe(only);
  const excludeRe = wordRe(exclude);
  // A job qualifies when its title has a keyword, or a keyword names its level (e.g. "intern")
  const roleOk = (j: any) => !(excludeRe && excludeRe.test(j.title || ''))
    && (!onlyRe || onlyRe.test(j.title || '') || only.includes(String(j.experience_level || '').toLowerCase()));

  const marks = OPEN_STATUSES.map(() => '?').join(', ');
  const feed = await dbAll(
    `SELECT j.id, j.title, j.company, j.description, j.tags, j.experience_level,
            (SELECT a.status FROM applications a WHERE a.job_id = j.id AND a.user_id = ?) AS app_status
     FROM jobs j
     WHERE j.id NOT IN (SELECT job_id FROM applications WHERE user_id = ? AND status NOT IN (${marks}))
     ORDER BY COALESCE(NULLIF(j.posted_at, ''), j.scraped_at) DESC, j.scraped_at DESC, j.id
     LIMIT ${FEED_CAP}`,
    [userId, userId, ...OPEN_STATUSES],
  );

  // The same posting often appears on several boards — prepare it once
  const seen = new Set<string>();
  const key = (j: any) => `${j.title}|${j.company}`.toLowerCase().replace(/[^a-z0-9|]+/g, ' ').trim();
  const eligible = feed
    .filter(roleOk)
    .map(j => ({ job: j, match: matchProfileToJob(profile, j) }))
    .filter(s => {
      if (opts.minMatch > 0 && (s.match.score === null || s.match.score < opts.minMatch)) return false;
      const k = key(s.job);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  const picked = opts.limit > 0 ? eligible.slice(0, opts.limit) : eligible;

  return {
    feed: feed.length,
    eligible: eligible.length,
    jobs: picked.map(({ job, match }) => ({
      id: job.id, title: job.title, company: job.company, match: match.score, alreadyPrepared: !!job.app_status,
    })),
  };
}
