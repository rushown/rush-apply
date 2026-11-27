/**
 * localLLM.ts — find, start and talk to the local Claude-compatible LLM (../local-llm).
 *
 *   LOCAL_LLM_DIR      folder with start.sh, bin/llama-server, .api-key (default: <repo>/local-llm,
 *                      or ../local-llm when only that one is installed)
 *   LOCAL_LLM_URL      gateway URL (default http://127.0.0.1:8090)
 *   LOCAL_LLM_API_KEY  gateway key (default: read from LOCAL_LLM_DIR/.api-key)
 *
 * If the gateway is already running (e.g. started by scripts/autoapply.sh or by hand) it is
 * used as is; otherwise the server starts it on demand and stops it again on shutdown.
 */
import { spawn, ChildProcess } from 'child_process';
import { existsSync, readFileSync, mkdirSync, openSync } from 'fs';
import { join, resolve } from 'path';

// <repo>/local-llm (shipped in this repo), or a sibling ../local-llm install from before it was
const REPO_DIR = join(__dirname, '../../../local-llm');
const SIBLING_DIR = join(__dirname, '../../../../local-llm');
const isInstalled = (d: string) => existsSync(join(d, 'bin/llama-server')) && existsSync(join(d, 'start.sh'));
const DIR = resolve(process.env.LOCAL_LLM_DIR
  || (isInstalled(REPO_DIR) || !isInstalled(SIBLING_DIR) ? REPO_DIR : SIBLING_DIR));
const URL_ = (process.env.LOCAL_LLM_URL || 'http://127.0.0.1:8090').replace(/\/+$/, '');

let child: ChildProcess | null = null;
let starting: Promise<void> | null = null;

export interface LLMStatus { installed: boolean; running: boolean; model: string | null; url: string; managed: boolean; }

function apiKey(): string {
  if (process.env.LOCAL_LLM_API_KEY) return process.env.LOCAL_LLM_API_KEY;
  try { return readFileSync(join(DIR, '.api-key'), 'utf8').trim(); } catch { return ''; }
}

export function installed(): boolean {
  return existsSync(join(DIR, 'start.sh')) && existsSync(join(DIR, 'bin/llama-server')) && !!apiKey();
}

async function healthy(): Promise<boolean> {
  try { return (await fetch(`${URL_}/health`, { signal: AbortSignal.timeout(2000) })).ok; } catch { return false; }
}

async function modelName(): Promise<string | null> {
  try {
    const r = await fetch(`${URL_}/v1/models`, { headers: { 'x-api-key': apiKey() }, signal: AbortSignal.timeout(3000) });
    const data = await r.json() as any;
    return data?.data?.[0]?.id || null;
  } catch { return null; }
}

export async function status(): Promise<LLMStatus> {
  const running = await healthy();
  return { installed: installed(), running, model: running ? await modelName() : null, url: URL_, managed: !!child };
}

/** Make sure the gateway answers; start ../local-llm/start.sh if needed (waits for the model to load). */
export async function ensureRunning(): Promise<{ baseUrl: string; apiKey: string; model: string }> {
  if (!(await healthy())) {
    if (!installed()) {
      throw new Error(`Local AI is not reachable at ${URL_} and not installed at ${DIR} — run local-llm/setup.sh, or start it and set LOCAL_LLM_URL`);
    }
    starting ||= start().finally(() => { starting = null; });
    await starting;
  }
  return { baseUrl: URL_, apiKey: apiKey(), model: (await modelName()) || 'local' };
}

async function start(): Promise<void> {
  mkdirSync(join(DIR, 'logs'), { recursive: true });
  const log = openSync(join(DIR, 'logs/managed-by-rushapply.log'), 'a');
  const port = new URL(URL_).port || '8090';
  // Own process group so stop() takes down llama-server too
  child = spawn(join(DIR, 'start.sh'), [], {
    cwd: DIR, detached: true, stdio: ['ignore', log, log],
    env: { ...process.env, LLM_GATEWAY_PORT: port },
  });
  child.on('exit', () => { child = null; });
  console.log(`[local-llm] starting ${DIR} (pid ${child.pid})`);
  for (let i = 0; i < 240; i++) {
    if (await healthy()) { console.log('[local-llm] ready'); return; }
    if (!child) throw new Error(`Local AI exited while starting — see ${join(DIR, 'logs')}`);
    await new Promise(r => setTimeout(r, 1000));
  }
  stop();
  throw new Error('Local AI did not start within 4 minutes');
}

/** Stop the gateway if this server started it. */
export function stop(): void {
  if (!child?.pid) return;
  try { process.kill(-child.pid, 'SIGTERM'); } catch { /* already gone */ }
  child = null;
}
