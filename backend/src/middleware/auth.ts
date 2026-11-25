import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { config } from '../config';

export interface AuthRequest extends Request {
  userId?: string;
}

/** Verify JWT from HTTP-only cookie or Authorization header */
export function requireAuth(req: AuthRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  const token = req.cookies?.token || (header?.startsWith('Bearer ') ? header.slice(7) : undefined);
  if (!token) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }
  try {
    const payload = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] }) as { userId: string };
    req.userId = payload.userId;
    next();
  } catch {
    res.status(401).json({ error: 'Session expired — please sign in again' });
  }
}

/** Like requireAuth, but never rejects: sets req.userId when a valid session is present. */
export function optionalAuth(req: AuthRequest, _res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  const token = req.cookies?.token || (header?.startsWith('Bearer ') ? header.slice(7) : undefined);
  if (token) {
    try {
      req.userId = (jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] }) as { userId: string }).userId;
    } catch { /* anonymous */ }
  }
  next();
}

/** Validate internal API key for agent-to-backend calls (constant-time compare). */
export function requireApiKey(req: Request, res: Response, next: NextFunction): void {
  const key = String(req.headers['x-api-key'] || '');
  const expected = config.internalApiKey;
  const ok = !!expected && key.length === expected.length
    && crypto.timingSafeEqual(Buffer.from(key), Buffer.from(expected));
  if (!ok) {
    res.status(403).json({ error: 'Forbidden' });
    return;
  }
  next();
}

/** Wrap async route handlers so rejections reach the error middleware (Express 4). */
export const asyncHandler = <T extends Request>(
  fn: (req: T, res: Response, next: NextFunction) => Promise<unknown>,
) => (req: T, res: Response, next: NextFunction) => { fn(req, res, next).catch(next); };
