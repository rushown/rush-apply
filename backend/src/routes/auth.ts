import { Router, Request, Response, CookieOptions } from 'express';
import { body, validationResult } from 'express-validator';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { randomUUID as uuidv4 } from 'crypto';
import { dbGet, dbRun } from '../db/database';
import { config } from '../config';
import { rowToProfile } from '../services/profile';
import { asyncHandler } from '../middleware/auth';

const router = Router();

const DAY = 24 * 60 * 60 * 1000;
/** Used when the email doesn't exist so login timing doesn't reveal registered accounts. */
const DUMMY_HASH = bcrypt.hashSync('timing-equaliser-not-a-real-password', 12);

const cookieOpts = (rememberMe: boolean): CookieOptions => ({
  httpOnly: true,
  secure: config.cookieSecure || config.cookieSameSite === 'none',
  sameSite: config.cookieSameSite,
  path: '/',
  maxAge: rememberMe ? 7 * DAY : DAY,
});

function issueSession(res: Response, userId: string, rememberMe: boolean) {
  const token = jwt.sign({ userId }, config.jwtSecret, { algorithm: 'HS256', expiresIn: rememberMe ? '7d' : '1d' });
  res.cookie('token', token, cookieOpts(rememberMe));
}

function firstError(req: Request): string | null {
  const errors = validationResult(req);
  return errors.isEmpty() ? null : String(errors.array()[0].msg);
}

/** POST /api/auth/register */
router.post('/register', [
  body('email').isEmail().withMessage('Enter a valid email').bail().normalizeEmail(),
  body('password').isLength({ min: 8, max: 128 }).withMessage('Password must be 8–128 characters'),
  body('fullName').trim().isLength({ min: 2, max: 120 }).withMessage('Name must be 2–120 characters'),
], asyncHandler(async (req: Request, res: Response) => {
  const err = firstError(req);
  if (err) return res.status(400).json({ error: err });

  const { email, password, fullName } = req.body;
  const existing = await dbGet('SELECT id FROM users WHERE email = ?', [email]);
  if (existing) return res.status(409).json({ error: 'Email already registered' });

  const passwordHash = await bcrypt.hash(password, 12);
  const id = uuidv4();
  await dbRun(
    'INSERT INTO users (id, email, password_hash, full_name) VALUES (?, ?, ?, ?)',
    [id, email, passwordHash, fullName],
  );

  issueSession(res, id, false);
  const row = await dbGet('SELECT * FROM users WHERE id = ?', [id]);
  return res.status(201).json(rowToProfile(row));
}));

/** POST /api/auth/login */
router.post('/login', [
  body('email').isEmail().withMessage('Enter a valid email').bail().normalizeEmail(),
  body('password').isString().notEmpty().withMessage('Password required'),
], asyncHandler(async (req: Request, res: Response) => {
  const err = firstError(req);
  if (err) return res.status(400).json({ error: err });

  const { email, password, rememberMe } = req.body;
  const user = await dbGet('SELECT * FROM users WHERE email = ?', [email]);
  const hash = user?.password_hash || DUMMY_HASH;
  const valid = await bcrypt.compare(String(password), hash);
  if (!user || !valid) return res.status(401).json({ error: 'Invalid email or password' });

  issueSession(res, user.id, !!rememberMe);
  return res.json(rowToProfile(user));
}));

/** POST /api/auth/logout */
router.post('/logout', (_req, res) => {
  const { maxAge, ...opts } = cookieOpts(false);
  res.clearCookie('token', opts);
  res.json({ ok: true });
});

export default router;
