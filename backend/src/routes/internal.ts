/**
 * internal.ts — automation endpoints for scripts/autoapply.sh.
 * Every route requires the INTERNAL_API_KEY in `x-api-key`; disabled when it is unset.
 *
 *   POST /api/internal/refresh-jobs        reset the job pool and scrape fresh listings
 *   POST /api/internal/auto-apply/plan     newest feed jobs for a user, ranked by skill match
 *   POST /api/internal/auto-apply/prepare  build the tailored application for one job
 */
import { Router, Request, Response } from 'express';
import { body, validationResult } from 'express-validator';
import { dbAll, dbGet, dbRun } from '../db/database';
import { requireApiKey, asyncHandler } from '../middleware/auth';
import { runScrape } from '../services/scraper';
import { matchProfileToJob } from '../services/ai';
import { rowToProfile, profileGaps } from '../services/profile';
import { prepareApplication, ApplyError } from './applications';

const router = Router();
router.use(requireApiKey);

const FEED_CAP = Number(process.env.JOB_FEED_CAP) || 500;
const OPEN_STATUSES = ['draft', 'pending'];

function invalid(req: Request, res: Response): boolean {
  const errors = validationResult(req);
  if (errors.isEmpty()) return false;
  res.status(400).json({ error: String(errors.array()[0].msg) });
  return true;
}

async function userByEmail(email: string) {
  return dbGet('SELECT * FROM users WHERE email = ?', [email]);
}

/**
 * Reset the job pool: unsent drafts and every job nobody has submitted an
 * application for are removed, then a fresh scrape runs. Submitted
 * applications (and their jobs) are kept for tracking.
 */
router.post('/refresh-jobs', asyncHandler(async (_req: Request, res: Response) => {
  const t0 = Date.now();
  const marks = OPEN_STATUSES.map(() => '?').join(', ');
  const count = async () => Number((await dbGet('SELECT COUNT(*) AS n FROM jobs'))?.n || 0);
  const before = await count();

  // Keep a copy so a failed scrape (network down, boards timing out) can't wipe the pool
  await dbRun('DROP TABLE IF EXISTS refresh_backup_apps');
  await dbRun('DROP TABLE IF EXISTS refresh_backup_jobs');
  await dbRun(`CREATE TABLE refresh_backup_apps AS SELECT * FROM applications WHERE status IN (${marks})`, OPEN_STATUSES);
  const removedDrafts = await dbRun(`DELETE FROM applications WHERE status IN (${marks})`, OPEN_STATUSES);
  await dbRun('CREATE TABLE refresh_backup_jobs AS SELECT * FROM jobs WHERE id NOT IN (SELECT job_id FROM applications)');
  const removedJobs = await dbRun('DELETE FROM jobs WHERE id NOT IN (SELECT job_id FROM applications)');

  let restored = false;
  try {
    await runScrape();
    const kept = before - removedJobs;
    const fresh = (await count()) - kept;
    const minFresh = Math.min(removedJobs, Math.max(50, Math.round(removedJobs * 0.3)));
    if (fresh < minFresh) {
      restored = true;
      console.warn(`[refresh] only ${fresh} jobs scraped (need ${minFresh}) — restoring the previous pool`);
    }
  } catch (e) {
    restored = true;
    console.error('[refresh] scrape failed — restoring the previous pool:', (e as Error).message);
  }
  if (restored) {
    await dbRun('INSERT INTO jobs SELECT * FROM refresh_backup_jobs WHERE url NOT IN (SELECT url FROM jobs)');
    await dbRun(`INSERT INTO applications SELECT * FROM refresh_backup_apps
                 WHERE job_id IN (SELECT id FROM jobs)
                   AND NOT EXISTS (SELECT 1 FROM applications a
                                   WHERE a.user_id = refresh_backup_apps.user_id AND a.job_id = refresh_backup_apps.job_id)`);
  }
  await dbRun('DROP TABLE refresh_backup_apps');
  await dbRun('DROP TABLE refresh_backup_jobs');

  res.json({
    removedDrafts: restored ? 0 : removedDrafts, removedJobs: restored ? 0 : removedJobs,
    jobs: await count(), restored, seconds: Math.round((Date.now() - t0) / 1000),
  });
}));

/** Newest feed jobs (same rules as the UI feed) the user hasn't applied to, scored by keyword match. */
router.post('/auto-apply/plan', [
  body('email').isEmail().withMessage('email required').bail().normalizeEmail(),
  body('limit').optional().isInt({ min: 0, max: FEED_CAP }),
  body('minMatch').optional().isInt({ min: 0, max: 100 }),
  body('only').optional().isArray({ max: 100 }),
  body('only.*').isString().isLength({ min: 1, max: 60 }),
  body('exclude').optional().isArray({ max: 100 }),
  body('exclude.*').isString().isLength({ min: 1, max: 60 }),
], asyncHandler(async (req: Request, res: Response) => {
  if (invalid(req, res)) return;
  const user = await userByEmail(req.body.email);
  if (!user) return res.status(404).json({ error: `No RushApply account for ${req.body.email}` });
  const profile = rowToProfile(user);
  const gaps = profileGaps(profile);
  if (gaps.length) return res.status(422).json({ error: `Complete the CV first: add ${gaps.join(', ')}`, gaps });

  const limit = req.body.limit === undefined ? 20 : Number(req.body.limit);  // 0 = every eligible job
  const minMatch = Number(req.body.minMatch ?? 0);
  const marks = OPEN_STATUSES.map(() => '?').join(', ');

  const feed = await dbAll(
    `SELECT j.id, j.title, j.company, j.description, j.tags, j.experience_level,
            (SELECT a.status FROM applications a WHERE a.job_id = j.id AND a.user_id = ?) AS app_status
     FROM jobs j
     WHERE j.id NOT IN (SELECT job_id FROM applications WHERE user_id = ? AND status NOT IN (${marks}))
     ORDER BY COALESCE(NULLIF(j.posted_at, ''), j.scraped_at) DESC, j.scraped_at DESC, j.id
     LIMIT ${FEED_CAP}`,
    [user.id, user.id, ...OPEN_STATUSES],
  );

  const scored = feed.map(j => ({ job: j, match: matchProfileToJob(profile, j) }));
  // The same posting often appears on several boards — prepare it once
  const seen = new Set<string>();
  const key = (j: any) => `${j.title}|${j.company}`.toLowerCase().replace(/[^a-z0-9|]+/g, ' ').trim();
  // Optional role filter: a job qualifies when its title contains one of the keywords,
  // or a keyword names its experience level (e.g. "intern")
  const only: string[] = (req.body.only || []).map((k: string) => k.toLowerCase().trim()).filter(Boolean);
  const words = (list: string[]) => list.length
    ? new RegExp(`(^|[^a-z0-9])(${list.map(k => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})($|[^a-z0-9])`, 'i')
    : null;
  const excludeRe = words((req.body.exclude || []).map((k: string) => k.toLowerCase().trim()).filter(Boolean));
  const onlyRe = words(only);
  const roleOk = (j: any) => !(excludeRe && excludeRe.test(j.title || ''))
    && (!onlyRe || onlyRe.test(j.title || '') || only.includes(String(j.experience_level || '').toLowerCase()));

  const eligible = scored.filter(s => {
    if (!roleOk(s.job)) return false;
    // minMatch 0 = every job, including ones with no recognisable skills to score
    if (minMatch > 0 && (s.match.score === null || s.match.score < minMatch)) return false;
    const k = key(s.job);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const picked = limit > 0 ? eligible.slice(0, limit) : eligible;

  return res.json({
    feed: feed.length,
    eligible: eligible.length,
    jobs: picked.map(({ job, match }) => ({
      id: job.id, title: job.title, company: job.company,
      match: match.score, alreadyPrepared: !!job.app_status,
    })),
  });
}));

/** Prepare one application (no per-hour cap — the caller is the trusted batch script). */
router.post('/auto-apply/prepare', [
  body('email').isEmail().withMessage('email required').bail().normalizeEmail(),
  body('jobId').isString().isLength({ min: 1, max: 64 }).withMessage('jobId required'),
], asyncHandler(async (req: Request, res: Response) => {
  if (invalid(req, res)) return;
  const user = await userByEmail(req.body.email);
  if (!user) return res.status(404).json({ error: `No RushApply account for ${req.body.email}` });
  try {
    const t0 = Date.now();
    const { application, created, ai } = await prepareApplication(user.id, req.body.jobId);
    return res.status(created ? 201 : 200).json({
      id: application!.id, created, aiGenerated: application!.aiGenerated, ai,
      matchScore: application!.matchScore, seconds: Math.round((Date.now() - t0) / 1000),
    });
  } catch (e) {
    if (e instanceof ApplyError) return res.status(e.status).json({ error: e.message, ...e.extra });
    throw e;
  }
}));

export default router;
