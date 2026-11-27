/**
 * autopilot.ts — start, watch and cancel the web autopilot for the signed-in user.
 *
 *   GET  /api/autopilot          availability, local-AI status and the latest run
 *   POST /api/autopilot/runs     start a run  { limit, minMatch, roles, refreshJobs, replaceDrafts }
 *   POST /api/autopilot/cancel   stop the current run after the job in progress
 */
import { Router, Response } from 'express';
import { body, validationResult } from 'express-validator';
import { requireAuth, asyncHandler, AuthRequest } from '../middleware/auth';
import { getStatus, startRun, cancelRun, recentRuns, MAX_JOBS } from '../services/autopilot';
import { ApplyError } from './applications';

const router = Router();
router.use(requireAuth);

router.get('/', asyncHandler(async (req: AuthRequest, res: Response) => {
  res.json({ ...(await getStatus(req.userId!)), history: await recentRuns(req.userId!) });
}));

router.post('/runs', [
  body('limit').optional().isInt({ min: 0, max: MAX_JOBS }).withMessage(`limit must be 0–${MAX_JOBS}`),
  body('minMatch').optional().isInt({ min: 0, max: 100 }).withMessage('minMatch must be 0–100'),
  body('roles').optional().custom(v => v === 'tech' || v === 'all'
    || (Array.isArray(v) && v.length <= 50 && v.every(k => typeof k === 'string' && k.trim().length > 0 && k.length <= 60)))
    .withMessage('roles must be "tech", "all" or a list of keywords'),
  body('refreshJobs').optional().isBoolean(),
  body('replaceDrafts').optional().isBoolean(),
], asyncHandler(async (req: AuthRequest, res: Response) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ error: String(errors.array()[0].msg) });
  try {
    const runId = await startRun(req.userId!, {
      limit: Number(req.body.limit ?? 20),
      minMatch: Number(req.body.minMatch ?? 30),
      roles: req.body.roles ?? 'tech',
      refreshJobs: req.body.refreshJobs !== false,
      replaceDrafts: req.body.replaceDrafts === true,
    });
    return res.status(202).json({ runId });
  } catch (e) {
    if (e instanceof ApplyError) return res.status(e.status).json({ error: e.message, ...e.extra });
    throw e;
  }
}));

router.post('/cancel', asyncHandler(async (req: AuthRequest, res: Response) => {
  const ok = await cancelRun(req.userId!);
  res.status(ok ? 200 : 404).json(ok ? { ok: true } : { error: 'No autopilot run in progress' });
}));

export default router;
