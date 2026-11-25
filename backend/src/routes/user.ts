import { Router, Response } from 'express';
import { body, validationResult } from 'express-validator';
import { dbGet, dbRun } from '../db/database';
import { requireAuth, AuthRequest, asyncHandler } from '../middleware/auth';
import { generateResume } from '../services/ai';
import {
  rowToProfile, safeUrl, sanitizeEducation, sanitizeExperience, sanitizeProjects, sanitizeSkills, profileGaps,
} from '../services/profile';
import { listApplications } from './applications';

const router = Router();
router.use(requireAuth);

async function loadProfile(userId: string) {
  const row = await dbGet('SELECT * FROM users WHERE id = ?', [userId]);
  return row ? rowToProfile(row) : null;
}

/** GET /api/user/profile — full CV-builder profile */
router.get('/profile', asyncHandler(async (req: AuthRequest, res: Response) => {
  const profile = await loadProfile(req.userId!);
  if (!profile) return res.status(401).json({ error: 'Account no longer exists' });
  return res.json({ ...profile, gaps: profileGaps(profile) });
}));

const text = (max: number) => (v: unknown) => typeof v === 'string' ? v.trim().slice(0, max) : undefined;

/**
 * PUT /api/user/profile — partial update. Only fields present in the body change.
 * Every field is sanitised server-side (lengths, list sizes, http(s)-only links).
 */
router.put('/profile', [
  body('fullName').optional().isString().trim().isLength({ min: 2, max: 120 }).withMessage('Name must be 2–120 characters'),
  body(['title', 'phone', 'location', 'summary', 'linkedin', 'github', 'portfolio']).optional().isString(),
  body(['skills', 'experience', 'education', 'certifications', 'projects']).optional().isArray(),
], asyncHandler(async (req: AuthRequest, res: Response) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ error: String(errors.array()[0].msg) });

  const b = req.body;
  const updates: Record<string, unknown> = {};
  if (b.fullName !== undefined) updates.full_name = text(120)(b.fullName);
  if (b.title !== undefined) updates.title = text(160)(b.title);
  if (b.phone !== undefined) updates.phone = text(40)(b.phone);
  if (b.location !== undefined) updates.location = text(120)(b.location);
  if (b.summary !== undefined) updates.summary = text(2000)(b.summary);
  if (b.linkedin !== undefined) updates.linkedin = safeUrl(b.linkedin);
  if (b.github !== undefined) updates.github = safeUrl(b.github);
  if (b.portfolio !== undefined) updates.portfolio = safeUrl(b.portfolio);
  if (b.skills !== undefined) updates.skills = JSON.stringify(sanitizeSkills(b.skills));
  if (b.experience !== undefined) updates.experience = JSON.stringify(sanitizeExperience(b.experience));
  if (b.education !== undefined) updates.education = JSON.stringify(sanitizeEducation(b.education));
  if (b.projects !== undefined) updates.projects = JSON.stringify(sanitizeProjects(b.projects));
  if (b.certifications !== undefined) {
    const certs = (Array.isArray(b.certifications) ? b.certifications : [])
      .map((c: unknown) => text(200)(c)).filter(Boolean).slice(0, 20);
    updates.certifications = JSON.stringify(certs);
  }

  const cols = Object.keys(updates);
  if (cols.length) {
    // Column names come from the fixed whitelist above — never from user input.
    await dbRun(
      `UPDATE users SET ${cols.map(c => `${c} = ?`).join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
      [...cols.map(c => updates[c]), req.userId],
    );
  }

  const profile = await loadProfile(req.userId!);
  return res.json({ ...profile!, gaps: profileGaps(profile!) });
}));

/** POST /api/user/resume/generate — free-form plain-text resume for a pasted JD */
router.post('/resume/generate', [
  body('jobDescription').isString().trim().isLength({ min: 20, max: 10_000 })
    .withMessage('Paste a job description (20–10,000 characters)'),
], asyncHandler(async (req: AuthRequest, res: Response) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ error: String(errors.array()[0].msg) });

  const profile = await loadProfile(req.userId!);
  if (!profile) return res.status(401).json({ error: 'Account no longer exists' });

  try {
    const resume = await generateResume(profile, req.body.jobDescription);
    await dbRun('UPDATE users SET resume_text = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [resume, req.userId]);
    return res.json({ resume });
  } catch (e: any) {
    console.error('[resume/generate]', e.message);
    return res.status(503).json({ error: 'AI service is busy — please try again in a minute' });
  }
}));

/** GET /api/user/applications — kept for backward compatibility; prefer /api/applications */
router.get('/applications', asyncHandler(async (req: AuthRequest, res: Response) => {
  return res.json(await listApplications(req.userId!));
}));

export default router;
