/**
 * applications.ts — the Apply flow.
 *
 *   POST   /api/applications/prepare   build a tailored application package for a job
 *                                       (tailored CV + cover letter + match report) → status "draft"
 *   GET    /api/applications            list the user's applications
 *   GET    /api/applications/:id        full package (CV, cover letter, job details)
 *   PATCH  /api/applications/:id        edit CV / cover letter / notes, or move status
 *   DELETE /api/applications/:id        remove an application
 */
import { Router, Response } from 'express';
import { body, param, validationResult } from 'express-validator';
import rateLimit from 'express-rate-limit';
import { randomUUID as uuidv4 } from 'crypto';
import { dbAll, dbGet, dbRun } from '../db/database';
import { requireAuth, AuthRequest, asyncHandler } from '../middleware/auth';
import { tailorCV, generateCoverLetterFor } from '../services/ai';
import { documentTexts } from '../services/documents';
import { rowToProfile, profileGaps, sanitizeCV } from '../services/profile';

export const APPLICATION_STATUSES = [
  'draft', 'pending', 'applied', 'interviewing', 'offer', 'rejected', 'withdrawn', 'failed',
] as const;
export type ApplicationStatus = typeof APPLICATION_STATUSES[number];

const router = Router();
router.use(requireAuth);

/** SQLite CURRENT_TIMESTAMP is UTC without a zone marker — make it unambiguous ISO. */
export const isoDate = (v: unknown): string | null => {
  if (!v) return null;
  const s = String(v);
  return /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s) ? `${s.replace(' ', 'T')}Z` : s;
};

const parseList = (v: unknown): string[] => { try { return JSON.parse(String(v || '[]')); } catch { return []; } };

function rowToApplication(r: any, includePackage = false) {
  let cv: unknown = null;
  let legacyResume: string | undefined;
  if (r.tailored_resume) {
    try { cv = JSON.parse(r.tailored_resume); } catch { legacyResume = r.tailored_resume; }
  }
  const base = {
    id: r.id,
    jobId: r.job_id,
    status: r.status as ApplicationStatus,
    notes: r.notes || '',
    matchScore: r.match_score ?? null,
    matchedKeywords: parseList(r.matched_keywords),
    missingKeywords: parseList(r.missing_keywords),
    aiGenerated: !!r.ai_generated,
    appliedAt: isoDate(r.applied_at),
    submittedAt: isoDate(r.submitted_at),
    updatedAt: isoDate(r.updated_at),
    // flat job fields (list views)
    title: r.title,
    company: r.company,
    url: r.url,
    applyUrl: r.apply_url || r.url,
    location: r.location,
    source: r.source,
  };
  if (!includePackage) return base;
  return {
    ...base,
    coverLetter: r.cover_letter || '',
    cv,
    legacyResume,
    job: {
      id: r.job_id, title: r.title, company: r.company, url: r.url,
      applyUrl: r.apply_url || r.url, location: r.location, source: r.source,
      description: r.description || '',
    },
  };
}

const SELECT_APP = `
  SELECT a.*, j.title, j.company, j.url, j.apply_url, j.location, j.source, j.description
  FROM applications a
  JOIN jobs j ON a.job_id = j.id`;

export async function listApplications(userId: string) {
  const rows = await dbAll(`${SELECT_APP} WHERE a.user_id = ? ORDER BY a.updated_at DESC, a.applied_at DESC`, [userId]);
  return rows.map(r => rowToApplication(r));
}

async function getApplication(userId: string, id: string) {
  const row = await dbGet(`${SELECT_APP} WHERE a.id = ? AND a.user_id = ?`, [id, userId]);
  return row ? rowToApplication(row, true) : null;
}

export class ApplyError extends Error {
  constructor(public status: number, message: string, public extra: Record<string, unknown> = {}) { super(message); }
}

/**
 * Create (or regenerate) the tailored application package for a job.
 * Idempotent per (user, job): returns the existing package unless `regenerate`.
 */
export async function prepareApplication(
  userId: string,
  jobId: string,
  opts: { regenerate?: boolean; status?: ApplicationStatus; notes?: string; requireCompleteProfile?: boolean } = {},
) {
  const job = await dbGet('SELECT * FROM jobs WHERE id = ?', [jobId]);
  if (!job) throw new ApplyError(404, 'This job is no longer available');

  const userRow = await dbGet('SELECT * FROM users WHERE id = ?', [userId]);
  if (!userRow) throw new ApplyError(401, 'Account no longer exists');
  const profile = rowToProfile(userRow);

  const gaps = profileGaps(profile);
  if (opts.requireCompleteProfile !== false && gaps.length) {
    throw new ApplyError(422, `Complete your CV first: add ${gaps.join(', ')}`, { gaps });
  }

  const existing = await dbGet('SELECT id, status FROM applications WHERE user_id = ? AND job_id = ?', [userId, jobId]);
  if (existing && !opts.regenerate) {
    if (opts.status && opts.status !== existing.status) {
      await updateStatus(userId, existing.id, opts.status, opts.notes);
    }
    return { application: await getApplication(userId, existing.id), created: false };
  }

  // The user's uploaded CV / cover letter, if any, inform the AI
  const docs = await documentTexts(userId);
  const [{ cv, match, aiGenerated: cvAI }, cover] = await Promise.all([
    tailorCV(sanitizeCV(profile), job, docs),
    generateCoverLetterFor(profile, job, undefined, docs),
  ]);

  const id = existing?.id || uuidv4();
  const cols = [
    JSON.stringify(cv), cover.text, match.score,
    JSON.stringify(match.matched), JSON.stringify(match.missing), (cvAI || cover.aiGenerated) ? 1 : 0,
  ];

  if (existing) {
    await dbRun(
      `UPDATE applications SET tailored_resume = ?, cover_letter = ?, match_score = ?, matched_keywords = ?,
         missing_keywords = ?, ai_generated = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?`,
      [...cols, id, userId],
    );
  } else {
    const status = opts.status || 'draft';
    try {
      await dbRun(
        `INSERT INTO applications (id, user_id, job_id, status, tailored_resume, cover_letter, match_score,
           matched_keywords, missing_keywords, ai_generated, notes, submitted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, userId, jobId, status, ...cols, opts.notes || null, status === 'applied' ? new Date().toISOString() : null],
      );
    } catch (e: any) {
      // A concurrent request (double click, second tab) created it first — return that one.
      if (!/unique|duplicate/i.test(e.message)) throw e;
      const winner = await dbGet('SELECT id FROM applications WHERE user_id = ? AND job_id = ?', [userId, jobId]);
      if (!winner) throw e;
      return { application: await getApplication(userId, winner.id), created: false };
    }
  }
  return {
    application: await getApplication(userId, id), created: !existing,
    ai: { cv: cvAI, coverLetter: cover.aiGenerated },
  };
}

async function updateStatus(userId: string, id: string, status: ApplicationStatus, notes?: string) {
  await dbRun(
    `UPDATE applications SET status = ?,
       submitted_at = CASE WHEN ? = 'applied' AND submitted_at IS NULL THEN ? ELSE submitted_at END,
       notes = COALESCE(?, notes), updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND user_id = ?`,
    [status, status, new Date().toISOString(), notes ?? null, id, userId],
  );
}

/** Tailoring calls an LLM — cap it per user to protect the AI budget. */
export const prepareLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: Number(process.env.PREPARE_LIMIT_PER_HOUR) || 40,
  keyGenerator: (req: any) => req.userId || req.ip,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'You have prepared a lot of applications this hour — please try again later' },
});

function validationError(req: AuthRequest, res: Response): boolean {
  const errors = validationResult(req);
  if (errors.isEmpty()) return false;
  res.status(400).json({ error: String(errors.array()[0].msg) });
  return true;
}

function handleApplyError(e: unknown, res: Response) {
  if (e instanceof ApplyError) return res.status(e.status).json({ error: e.message, ...e.extra });
  throw e;
}

router.get('/', asyncHandler(async (req: AuthRequest, res: Response) => {
  res.json(await listApplications(req.userId!));
}));

router.post('/prepare', prepareLimiter, [
  body('jobId').isString().trim().notEmpty().isLength({ max: 64 }).withMessage('jobId required'),
  body('regenerate').optional().isBoolean(),
], asyncHandler(async (req: AuthRequest, res: Response) => {
  if (validationError(req, res)) return;
  try {
    const { application, created } = await prepareApplication(req.userId!, req.body.jobId, { regenerate: !!req.body.regenerate });
    res.status(created ? 201 : 200).json(application);
  } catch (e) { handleApplyError(e, res); }
}));

const idParam = param('id').isString().isLength({ min: 1, max: 64 });

router.get('/:id', idParam, asyncHandler(async (req: AuthRequest, res: Response) => {
  if (validationError(req, res)) return;
  const app = await getApplication(req.userId!, req.params.id);
  if (!app) return res.status(404).json({ error: 'Application not found' });
  return res.json(app);
}));

router.patch('/:id', [
  idParam,
  body('status').optional().isIn(APPLICATION_STATUSES as unknown as string[]).withMessage('Invalid status'),
  body('notes').optional().isString().isLength({ max: 5000 }),
  body('coverLetter').optional().isString().isLength({ max: 10_000 }),
  body('cv').optional().isObject(),
], asyncHandler(async (req: AuthRequest, res: Response) => {
  if (validationError(req, res)) return;
  const { id } = req.params;
  const userId = req.userId!;
  const existing = await dbGet('SELECT id FROM applications WHERE id = ? AND user_id = ?', [id, userId]);
  if (!existing) return res.status(404).json({ error: 'Application not found' });

  const { status, notes, coverLetter, cv } = req.body;
  if (coverLetter !== undefined) {
    await dbRun('UPDATE applications SET cover_letter = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?',
      [coverLetter.trim(), id, userId]);
  }
  if (cv !== undefined) {
    await dbRun('UPDATE applications SET tailored_resume = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?',
      [JSON.stringify(sanitizeCV(cv)), id, userId]);
  }
  if (status !== undefined) await updateStatus(userId, id, status, notes);
  else if (notes !== undefined) {
    await dbRun('UPDATE applications SET notes = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?',
      [notes, id, userId]);
  }
  return res.json(await getApplication(userId, id));
}));

router.delete('/:id', idParam, asyncHandler(async (req: AuthRequest, res: Response) => {
  if (validationError(req, res)) return;
  const n = await dbRun('DELETE FROM applications WHERE id = ? AND user_id = ?', [req.params.id, req.userId]);
  if (!n) return res.status(404).json({ error: 'Application not found' });
  return res.json({ ok: true });
}));

export default router;
