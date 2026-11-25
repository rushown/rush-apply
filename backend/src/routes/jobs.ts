import { Router, Request, Response } from 'express';
import { query, param, validationResult } from 'express-validator';
import { dbAll, dbGet } from '../db/database';
import { requireAuth, optionalAuth, AuthRequest, asyncHandler } from '../middleware/auth';
import {
  isoDate, prepareApplication, prepareLimiter, ApplyError, APPLICATION_STATUSES, ApplicationStatus,
} from './applications';

const router = Router();

/** The feed only ever shows this many of the newest jobs. */
const FEED_CAP = Number(process.env.JOB_FEED_CAP) || 500;
/** Applications in these states are still in progress — the job stays in the feed. */
const OPEN_STATUSES = ['draft', 'pending'];

function timeAgo(iso: string): string {
  if (!iso) return 'recently';
  const diff  = Date.now() - new Date(iso).getTime();
  if (isNaN(diff) || diff < 0) return 'recently';
  const mins  = Math.floor(diff / 60_000);
  const hours = Math.floor(diff / 3_600_000);
  const days  = Math.floor(diff / 86_400_000);
  if (mins  < 2)  return 'just now';
  if (mins  < 60) return `${mins} minute${mins  !== 1 ? 's' : ''} ago`;
  if (hours < 24) return `${hours} hour${hours  !== 1 ? 's' : ''} ago`;
  if (days  < 30) return `${days} day${days     !== 1 ? 's' : ''} ago`;
  const mo = Math.floor(days / 30);
  return `${mo} month${mo !== 1 ? 's' : ''} ago`;
}

/**
 * GET /api/jobs
 * Paginated, filterable job listings — returns location, salary, applyUrl
 */
router.get('/', optionalAuth, [
  query('page').optional().isInt({ min: 1 }),
  query('limit').optional().isInt({ min: 1, max: 50 }),
  query('search').optional().isString().trim().isLength({ max: 120 }),
  query('source').optional().isString().trim().isLength({ max: 80 }),
  query('location').optional().isString().trim().isLength({ max: 120 }),
  query('remote').optional().isBoolean(),
  query('salaryMin').optional().isInt({ min: 0 }),
], asyncHandler(async (req: AuthRequest, res: Response) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ error: 'Invalid filters' });
  const page      = Math.min(parseInt(req.query.page as string) || 1, 1000);
  const limit     = Math.min(parseInt(req.query.limit as string) || 20, 50);
  const offset    = (page - 1) * limit;
  const search    = req.query.search    as string;
  const source    = req.query.source    as string;
  const location  = req.query.location  as string;
  const remoteOnly = req.query.remote === 'true';
  const salaryMin = req.query.salaryMin ? parseInt(req.query.salaryMin as string) : null;

  let where = 'WHERE 1=1';
  const params: any[] = [];

  if (search) {
    where += ' AND (title LIKE ? OR company LIKE ? OR tags LIKE ? OR description LIKE ?)';
    params.push(`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`);
  }
  if (source)    { where += ' AND source = ?';      params.push(source); }
  if (location)  { where += ' AND location LIKE ?'; params.push(`%${location}%`); }
  if (remoteOnly){ where += ' AND is_remote = 1'; }
  if (salaryMin) { where += ' AND salary_min >= ?'; params.push(salaryMin); }
  // Jobs the signed-in user has applied to leave their feed (drafts stay until submitted)
  if (req.userId) {
    where += ` AND id NOT IN (SELECT job_id FROM applications WHERE user_id = ?
               AND status NOT IN (${OPEN_STATUSES.map(() => '?').join(', ')}))`;
    params.push(req.userId, ...OPEN_STATUSES);
  }

  // Only the newest FEED_CAP matching jobs are ever listed
  const order = `ORDER BY COALESCE(NULLIF(posted_at, ''), scraped_at) DESC, scraped_at DESC, id`;
  const feed = `SELECT * FROM jobs ${where} ${order} LIMIT ${FEED_CAP}`;

  const total = Number((await dbGet(`SELECT COUNT(*) as cnt FROM (${feed}) feed`, params))?.cnt || 0);
  const rows  = offset >= total ? [] : await dbAll(
    `SELECT id, title, company, location, url, apply_url,
            salary_min, salary_max, salary_currency,
            tags, source, is_remote, scraped_at,
            posted_at, job_type, experience_level,
            substr(description, 1, 400) AS description  -- preview only; full text via /api/jobs/:id
     FROM (${feed}) feed
     ${order}
     LIMIT ? OFFSET ?`,
    [...params, limit, offset],
  );

  return res.json({ jobs: rows.map(serializeJob), total, page, pages: Math.ceil(total / limit) });
}));

function serializeJob(j: any) {
  return {
    ...j,
    tags:            (() => { try { return JSON.parse(j.tags || '[]');          } catch { return []; }  })(),
    applyPayload:    (() => { try { return JSON.parse(j.apply_payload || '{}'); } catch { return {}; }  })(),
    isRemote:        !!j.is_remote,
    applyUrl:        j.apply_url || j.url,
    salaryMin:       j.salary_min,
    salaryMax:       j.salary_max,
    salaryCurrency:  j.salary_currency || 'USD',
    postedAt:        j.posted_at,
    postedAgo:       timeAgo(j.posted_at),
    jobType:         j.job_type || 'full-time',
    experienceLevel: j.experience_level || '',
    scrapedAt:       isoDate(j.scraped_at),
  };
}

/**
 * GET /api/jobs/sources
 * Returns list of all unique sources for filter UI
 */
router.get('/sources', asyncHandler(async (_req: Request, res: Response) => {
  const sources = await dbAll('SELECT DISTINCT source FROM jobs ORDER BY source');
  res.set('Cache-Control', 'public, max-age=300');
  return res.json(sources.map((s: any) => s.source));
}));

/**
 * POST /api/jobs/apply/:jobId
 * Backward-compatible endpoint (used by the Python agents). Prepares the tailored
 * application package and optionally records a status such as "applied" / "failed".
 */
router.post('/apply/:jobId', requireAuth, prepareLimiter, param('jobId').isString().isLength({ min: 1, max: 64 }), asyncHandler(async (req: AuthRequest, res: Response) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Invalid job id' });
  const requested = String(req.body?.status || '');
  const status = (APPLICATION_STATUSES as readonly string[]).includes(requested)
    ? requested as ApplicationStatus : undefined;
  const notes = typeof req.body?.notes === 'string' ? req.body.notes.slice(0, 5000) : undefined;
  try {
    const { application, created } = await prepareApplication(req.userId!, req.params.jobId, {
      status, notes, requireCompleteProfile: false,
    });
    return res.status(created ? 201 : 200).json({
      ...application,
      applicationId: application!.id,
    });
  } catch (e) {
    if (e instanceof ApplyError) return res.status(e.status).json({ error: e.message, ...e.extra });
    throw e;
  }
}));

/**
 * GET /api/jobs/:id
 * Single job with full description
 */
router.get('/:id', param('id').isString().isLength({ max: 64 }), asyncHandler(async (req: Request, res: Response) => {
  const job = await dbGet('SELECT * FROM jobs WHERE id = ?', [req.params.id]);
  if (!job) return res.status(404).json({ error: 'Job not found' });
  return res.json(serializeJob(job));
}));

export default router;
