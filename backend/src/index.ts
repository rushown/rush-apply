import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import { config, IS_PROD } from './config';
import { initDB, dbPing, closeDB } from './db/database';
import { startJobScraper } from './services/scraper';
import authRoutes from './routes/auth';
import jobRoutes from './routes/jobs';
import userRoutes from './routes/user';
import applicationRoutes from './routes/applications';
import internalRoutes from './routes/internal';
import autopilotRoutes from './routes/autopilot';
import documentRoutes from './routes/documents';
import { markInterruptedRuns } from './services/autopilot';
import * as localLLM from './services/localLLM';

const app = express();

app.disable('x-powered-by');
app.set('trust proxy', config.trustProxy);

/** Security headers — this is a JSON API, so lock CSP down completely. */
app.use(helmet({
  contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
  crossOriginResourcePolicy: { policy: 'same-site' },
}));

/** CORS — whitelist only */
app.use(cors({
  origin: (origin, cb) => {
    if (!origin || config.allowedOrigins.includes(origin)) return cb(null, true);
    cb(null, false);
  },
  credentials: true,
}));

/**
 * CSRF defence-in-depth: browsers always send Origin on cross-site state-changing
 * requests, so reject writes from origins that aren't whitelisted. Non-browser
 * clients (the Python agents, curl) send no Origin and are unaffected.
 */
app.use('/api', (req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.headers.origin;
  if (origin && !config.allowedOrigins.includes(origin)) {
    return res.status(403).json({ error: 'Cross-origin request blocked' });
  }
  return next();
});

/** General rate limit — 300 req / 15 min per IP */
app.use('/api', rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: Number(process.env.RATE_LIMIT_PER_15MIN) || 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests — please slow down' },
  // Automation endpoints are key-protected and called in long batches.
  // Autopilot progress is polled by the dashboard (signed-in, read-only)
  skip: (req) => req.path.startsWith('/internal/') || (req.method === 'GET' && req.path === '/autopilot'),
}));

/** Stricter limit on credential endpoints — brute-force protection */
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: { error: 'Too many sign-in attempts — try again in 15 minutes' },
});

app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());

/** Health check (DB-aware, for load balancers / docker healthcheck) */
app.get('/api/health', async (_req, res) => {
  const db = await dbPing();
  res.status(db ? 200 : 503).json({ status: db ? 'ok' : 'degraded', db, ts: Date.now() });
});

/** Routes */
app.use('/api/auth/login', authLimiter);
app.use('/api/auth/register', authLimiter);
app.use('/api/auth', authRoutes);
app.use('/api/jobs', jobRoutes);
app.use('/api/user/documents', documentRoutes);
app.use('/api/user', userRoutes);
app.use('/api/applications', applicationRoutes);
app.use('/api/internal', internalRoutes);
app.use('/api/autopilot', autopilotRoutes);

/** Unknown API route */
app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

/** Global error handler — never leak internals in production */
app.use((err: any, req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Malformed JSON body' });
  if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'Request body too large' });
  console.error(`[error] ${req.method} ${req.originalUrl} —`, err?.stack || err);
  if (res.headersSent) return undefined;
  return res.status(err?.status || 500).json({ error: IS_PROD ? 'Internal server error' : String(err?.message || err) });
});

process.on('unhandledRejection', (reason) => console.error('[unhandledRejection]', reason));

(async () => {
  await initDB();
  if (process.env.VERCEL) return; // serverless: no listener, no cron
  await markInterruptedRuns();

  if (config.enableScraper) startJobScraper();
  else console.log('[scraper] disabled via DISABLE_SCRAPER=true');

  const server = app.listen(config.port, () => console.log(`Backend running on :${config.port} (${IS_PROD ? 'production' : 'development'})`));

  const shutdown = (signal: string) => {
    console.log(`[shutdown] ${signal} received — closing server`);
    localLLM.stop();   // only if this server started it
    server.close(() => { closeDB(); process.exit(0); });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
})().catch((e) => {
  console.error('[fatal] startup failed:', e);
  process.exit(1);
});

export default app;
