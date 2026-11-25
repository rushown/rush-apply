/**
 * config.ts — centralised, validated environment configuration.
 * Fails fast in production when critical secrets are missing or weak.
 */

const env = process.env;

export const IS_PROD = env.NODE_ENV === 'production';

function required(name: string, devFallback: string): string {
  const v = env[name];
  if (v && v.trim()) return v.trim();
  if (IS_PROD) throw new Error(`[config] Missing required env var ${name}`);
  console.warn(`[config] ${name} not set — using insecure development default`);
  return devFallback;
}

const jwtSecret = required('JWT_SECRET', 'dev-only-insecure-jwt-secret-change-me');
if (IS_PROD && (jwtSecret.length < 32 || /change|secret_key|your_/i.test(jwtSecret))) {
  throw new Error('[config] JWT_SECRET must be a random string of at least 32 chars in production');
}

const sameSite = (env.COOKIE_SAMESITE || 'lax').toLowerCase();

export const config = {
  port: Number(env.PORT) || 8080,
  jwtSecret,
  databaseUrl: env.DATABASE_URL || './data/jobs.db',
  allowedOrigins: (env.ALLOWED_ORIGINS || 'http://localhost:3000')
    .split(',').map(s => s.trim()).filter(Boolean),
  /** Number of reverse proxies in front of the app (nginx = 1). */
  trustProxy: env.TRUST_PROXY !== undefined ? Number(env.TRUST_PROXY) || env.TRUST_PROXY : (IS_PROD ? 1 : 0),
  cookieSameSite: (['lax', 'strict', 'none'].includes(sameSite) ? sameSite : 'lax') as 'lax' | 'strict' | 'none',
  cookieSecure: env.COOKIE_SECURE !== undefined ? env.COOKIE_SECURE === 'true' : IS_PROD,
  enableScraper: env.DISABLE_SCRAPER !== 'true',
  internalApiKey: env.INTERNAL_API_KEY || '',
};
