/**
 * autopilot.ts — the web version of scripts/autoapply.sh.
 *
 * A signed-in user starts a run from the dashboard; the server then:
 *   1. makes sure the local LLM is up (starts ../local-llm if needed)
 *   2. optionally clears that user's unsent drafts and scrapes fresh listings
 *   3. picks feed jobs (role filter, skill match, limit) and prepares a tailored
 *      CV + cover letter for each with the local LLM only — no cloud fallback
 *
 * Nothing is sent to employers: drafts land on the dashboard for review.
 * One run at a time per server (the local LLM is CPU-bound); progress lives in
 * autopilot_runs so the dashboard can poll it and it survives page reloads.
 */
import { randomUUID } from 'crypto';
import { dbAll, dbGet, dbRun } from '../db/database';
import { withAIOverride } from './ai';
import { rowToProfile, profileGaps } from './profile';
import { runScrape } from './scraper';
import { planJobs, OPEN_STATUSES, FEED_CAP } from './planner';
import * as localLLM from './localLLM';
import { listDocuments } from './documents';
import { prepareApplication, ApplyError } from '../routes/applications';

export const MAX_JOBS = Math.min(Number(process.env.AUTOPILOT_MAX_JOBS) || 200, FEED_CAP);
const LOG_KEEP = 50;

export interface RunOptions {
  limit: number;            // 0 = all eligible (capped at MAX_JOBS)
  minMatch: number;
  roles: 'tech' | 'all' | string[];
  refreshJobs: boolean;     // scrape fresh listings first
  replaceDrafts: boolean;   // delete this user's unsent drafts first
}
interface LogEntry { title: string; company: string; ok: boolean; seconds: number; note?: string; applicationId?: string; }

let active: { runId: string; userId: string; cancel: boolean } | null = null;

/** Why the autopilot can't run on this deployment, or null when it can. */
export function unavailableReason(): string | null {
  if (process.env.VERCEL) return 'Autopilot needs a long-running server — it is not available on serverless deployments.';
  if (process.env.AUTOPILOT_ENABLED === 'false') return 'Autopilot is turned off on this server (AUTOPILOT_ENABLED=false).';
  return null;
}

/** Runs left "running" by a crash or restart can't resume — mark them. */
export async function markInterruptedRuns(): Promise<void> {
  await dbRun(
    `UPDATE autopilot_runs SET status = 'interrupted', stage = 'Server restarted during the run', finished_at = ?
     WHERE status = 'running'`, [new Date().toISOString()]);
}

const rowToRun = (r: any) => r && ({
  id: r.id, status: r.status, stage: r.stage, options: safeJSON(r.options, {}),
  total: Number(r.total), done: Number(r.done), failed: Number(r.failed),
  fallbacks: Number(r.fallbacks), skipped: Number(r.skipped),
  currentJob: r.current_job || null, log: safeJSON(r.log, []), error: r.error || null,
  startedAt: r.started_at, finishedAt: r.finished_at || null,
});
function safeJSON<T>(s: string, d: T): T { try { return JSON.parse(s); } catch { return d; } }

export async function latestRun(userId: string) {
  return rowToRun(await dbGet('SELECT * FROM autopilot_runs WHERE user_id = ? ORDER BY started_at DESC LIMIT 1', [userId]));
}

export async function getStatus(userId: string) {
  const reason = unavailableReason();
  const llm = reason ? null : await localLLM.status();
  return {
    available: !reason && !!llm && (llm.installed || llm.running),
    reason: reason || (llm && !llm.installed && !llm.running ? 'Local AI is not set up on this server — run local-llm/setup.sh.' : null),
    llm,
    maxJobs: MAX_JOBS,
    run: await latestRun(userId),
    documents: (await listDocuments(userId)).map(d => ({ kind: d.kind, filename: d.filename })),
    busy: !!active && active.userId !== userId,   // someone else's run holds the LLM
  };
}

export async function startRun(userId: string, opts: RunOptions): Promise<string> {
  const reason = unavailableReason();
  if (reason) throw new ApplyError(503, reason);
  if (active) {
    throw new ApplyError(409, active.userId === userId
      ? 'An autopilot run is already in progress.'
      : 'Another autopilot run is using the local AI right now — try again when it finishes.');
  }
  const user = await dbGet('SELECT * FROM users WHERE id = ?', [userId]);
  if (!user) throw new ApplyError(401, 'Account no longer exists');
  const gaps = profileGaps(rowToProfile(user));
  if (gaps.length) throw new ApplyError(422, `Complete your CV first: add ${gaps.join(', ')}`, { gaps });

  const runId = randomUUID();
  active = { runId, userId, cancel: false };
  try {
    await dbRun(
      `INSERT INTO autopilot_runs (id, user_id, status, stage, options, started_at) VALUES (?, ?, 'running', ?, ?, ?)`,
      [runId, userId, 'Starting', JSON.stringify(opts), new Date().toISOString()]);
  } catch (e) { active = null; throw e; }

  execute(runId, userId, opts)
    .catch(async (e) => {
      console.error('[autopilot] run failed:', e);
      await finish(runId, 'failed', { error: String(e?.message || e) });
    })
    .finally(() => { if (active?.runId === runId) active = null; });
  return runId;
}

export async function cancelRun(userId: string): Promise<boolean> {
  if (!active || active.userId !== userId) return false;
  active.cancel = true;
  await update(active.runId, { stage: 'Stopping after the current job…' });
  return true;
}

async function update(runId: string, f: Record<string, string | number>) {
  const cols: Record<string, string> = {
    stage: 'stage', total: 'total', done: 'done', failed: 'failed', fallbacks: 'fallbacks',
    skipped: 'skipped', currentJob: 'current_job', log: 'log', error: 'error',
  };
  const keys = Object.keys(f).filter(k => cols[k]);
  if (!keys.length) return;
  await dbRun(`UPDATE autopilot_runs SET ${keys.map(k => `${cols[k]} = ?`).join(', ')} WHERE id = ?`,
    [...keys.map(k => f[k]), runId]);
}

async function finish(runId: string, status: string, f: Record<string, string | number> = {}) {
  await update(runId, { currentJob: '', ...f });
  await dbRun('UPDATE autopilot_runs SET status = ?, finished_at = ? WHERE id = ?', [status, new Date().toISOString(), runId]);
}

async function execute(runId: string, userId: string, opts: RunOptions) {
  const cancelled = () => active?.runId === runId && active.cancel;

  await update(runId, { stage: 'Starting the local AI (first start loads the model, up to a minute)' });
  const llm = await localLLM.ensureRunning();
  const ai = { ...llm, timeoutMs: Number(process.env.AUTOPILOT_AI_TIMEOUT_MS) || 900_000 };

  if (opts.replaceDrafts) {
    await update(runId, { stage: 'Clearing your unsent drafts' });
    const marks = OPEN_STATUSES.map(() => '?').join(', ');
    await dbRun(`DELETE FROM applications WHERE user_id = ? AND status IN (${marks})`, [userId, ...OPEN_STATUSES]);
  }
  if (opts.refreshJobs && !cancelled()) {
    await update(runId, { stage: 'Fetching fresh job listings' });
    await runScrape();   // adds new listings; skips quietly if a scheduled scrape is already running
  }
  if (cancelled()) return finish(runId, 'cancelled', { stage: 'Cancelled' });

  await update(runId, { stage: 'Choosing jobs' });
  const user = await dbGet('SELECT * FROM users WHERE id = ?', [userId]);
  const limit = opts.limit > 0 ? Math.min(opts.limit, MAX_JOBS) : MAX_JOBS;
  const plan = await planJobs(userId, rowToProfile(user), {
    limit, minMatch: opts.minMatch,
    only: opts.roles === 'all' ? [] : opts.roles === 'tech' ? ['tech'] : opts.roles,
  });
  const todo = plan.jobs.filter(j => !j.alreadyPrepared);
  const skipped = plan.jobs.length - todo.length;
  await update(runId, { total: todo.length, skipped, stage: todo.length
    ? `Preparing ${todo.length} applications (${plan.eligible} eligible of ${plan.feed} in the feed)`
    : 'Nothing new to prepare — lower the match threshold or widen the roles' });

  const log: LogEntry[] = [];
  let done = 0, failed = 0, fallbacks = 0;
  for (const job of todo) {
    if (cancelled()) break;
    await update(runId, { currentJob: `${job.title} — ${job.company}` });
    const t0 = Date.now();
    const entry: LogEntry = { title: job.title, company: job.company, ok: true, seconds: 0 };
    try {
      const { application, ai: parts } = await withAIOverride(ai, () => prepareApplication(userId, job.id));
      entry.applicationId = application?.id;
      const templ = [parts?.cv === false && 'CV', parts?.coverLetter === false && 'cover letter'].filter(Boolean);
      if (templ.length) { fallbacks++; entry.note = `template ${templ.join(' + ')}`; }
      done++;
    } catch (e: any) {
      failed++;
      entry.ok = false;
      entry.note = e instanceof ApplyError ? e.message : 'Unexpected error';
      if (!(e instanceof ApplyError)) console.error('[autopilot] prepare failed:', e);
    }
    entry.seconds = Math.round((Date.now() - t0) / 1000);
    log.unshift(entry);
    if (log.length > LOG_KEEP) log.length = LOG_KEEP;
    await update(runId, { done, failed, fallbacks, log: JSON.stringify(log) });
  }

  if (cancelled()) return finish(runId, 'cancelled', { stage: `Cancelled after ${done} of ${todo.length}` });
  return finish(runId, 'done', { stage: `Prepared ${done} of ${todo.length}${failed ? `, ${failed} failed` : ''}` });
}

/** Recent runs, newest first (for the dashboard history). */
export async function recentRuns(userId: string, n = 5) {
  return (await dbAll('SELECT * FROM autopilot_runs WHERE user_id = ? ORDER BY started_at DESC LIMIT ?', [userId, n])).map(rowToRun);
}
