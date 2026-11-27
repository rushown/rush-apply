import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../utils/api';
import type { AutopilotOptions, AutopilotStatus } from '../../types';

const POLL_MS = 5000;
const LIMITS = [{ v: 10, l: '10 jobs' }, { v: 20, l: '20 jobs' }, { v: 50, l: '50 jobs' }, { v: 0, l: 'All eligible' }];
const MATCHES = [{ v: 0, l: 'Any match' }, { v: 20, l: '≥ 20% match' }, { v: 30, l: '≥ 30% match' }, { v: 50, l: '≥ 50% match' }];

const fmtDuration = (s: number) => (s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.round((s % 3600) / 60)}m`
  : s >= 60 ? `${Math.round(s / 60)} min` : `${s}s`);

/**
 * Starts and follows a server-side autopilot run: the local AI prepares a tailored
 * CV + cover letter for each chosen job. Drafts land in the list below; nothing is sent.
 */
export default function AutopilotPanel({ onProgress }: { onProgress: () => void }) {
  const [status, setStatus] = useState<AutopilotStatus | null>(null);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [roleMode, setRoleMode] = useState<'tech' | 'all' | 'custom'>('tech');
  const [customRoles, setCustomRoles] = useState('');
  const [opts, setOpts] = useState<Omit<AutopilotOptions, 'roles'>>({
    limit: 20, minMatch: 0, refreshJobs: true, replaceDrafts: false,
  });
  const lastDone = useRef<number | null>(null);

  const load = useCallback(async () => {
    try {
      const s = await api.getAutopilot();
      setStatus(s);
      setLoadError('');
      const done = s.run?.done ?? null;
      if (done !== null && lastDone.current !== null && done !== lastDone.current) onProgress();
      lastDone.current = done;
    } catch (e: any) {
      setLoadError(e.message || 'Could not load autopilot status');
    }
  }, [onProgress]);

  const running = status?.run?.status === 'running';
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!running && !status?.busy) return undefined;
    const t = setInterval(load, POLL_MS);
    return () => clearInterval(t);
  }, [running, status?.busy, load]);

  const start = async () => {
    setActionError('');
    const roles = roleMode === 'custom'
      ? customRoles.split(',').map(s => s.trim()).filter(Boolean)
      : roleMode;
    if (Array.isArray(roles) && !roles.length) { setActionError('Add at least one role keyword'); return; }
    if (opts.replaceDrafts && !window.confirm('Delete your unsent drafts before this run? Submitted applications are kept.')) return;
    setSubmitting(true);
    try {
      await api.startAutopilot({ ...opts, roles });
      lastDone.current = 0;
      await load();
      if (opts.replaceDrafts) onProgress();
    } catch (e: any) {
      setActionError(e.message || 'Could not start the autopilot');
    } finally { setSubmitting(false); }
  };

  const cancel = async () => {
    setActionError('');
    try { await api.cancelAutopilot(); await load(); }
    catch (e: any) { setActionError(e.message || 'Could not cancel'); }
  };

  if (loadError && !status) {
    return <div className="glass rounded-xl p-5 mb-10 text-sm text-red-400">{loadError}</div>;
  }
  if (!status) return <div className="glass rounded-xl p-5 mb-10 h-28 animate-pulse" aria-busy="true" />;

  const run = status.run;
  const processed = run ? run.done + run.failed : 0;
  const pct = run && run.total ? Math.round((processed / run.total) * 100) : 0;
  const okLog = run?.log.filter(l => l.ok) ?? [];
  const avg = okLog.length ? okLog.reduce((s, l) => s + l.seconds, 0) / okLog.length : 0;
  const eta = run && running && avg ? Math.round(avg * (run.total - processed)) : 0;

  const llmChip = !status.llm ? null : status.llm.running
    ? <span className="text-emerald-400">● {status.llm.model || 'local AI'} ready</span>
    : status.llm.installed
      ? <span className="text-zinc-500">○ local AI idle — starts with the run</span>
      : <span className="text-amber-300">○ local AI not set up</span>;

  return (
    <section className="glass rounded-xl p-5 mb-10" aria-labelledby="autopilot-title">
      <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
        <div>
          <h2 id="autopilot-title" className="font-display text-xl text-white">Autopilot</h2>
          <p className="text-xs text-zinc-500 mt-0.5">
            Prepares a tailored CV and cover letter for each matching job with the server's local AI.
            Nothing is sent to employers — review each draft, apply, then mark it submitted.
          </p>
        </div>
        <div className="text-[11px] font-mono">{llmChip}</div>
      </div>

      {status.available && (
        <p className="text-[11px] text-zinc-500 -mt-2 mb-4">
          {status.documents.length
            ? <>Using your uploaded {status.documents.map(d => (d.kind === 'cv' ? 'CV' : 'cover letter')).join(' and ')}.{' '}</>
            : <>Tip: upload the CV and cover letter you already use so the AI writes in your words.{' '}</>}
          <Link to="/resume" className="text-accent hover:underline">{status.documents.length ? 'Manage' : 'Upload'}</Link>
        </p>
      )}

      {!status.available ? (
        <p className="text-sm text-amber-200">{status.reason}</p>
      ) : running && run ? (
        <div>
          <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2">
            <p className="text-sm text-zinc-200">{run.stage}</p>
            {run.total > 0 && (
              <p className="text-xs font-mono text-zinc-500">
                {processed}/{run.total}{eta ? ` · ~${fmtDuration(eta)} left` : ''}
              </p>
            )}
          </div>
          <div className="h-2 rounded-full bg-white/5 overflow-hidden mb-3" role="progressbar"
            aria-valuemin={0} aria-valuemax={run.total || 1} aria-valuenow={processed}>
            <div className="h-full bg-accent transition-all duration-500" style={{ width: `${pct}%` }} />
          </div>
          {run.currentJob && <p className="text-xs text-zinc-400 truncate mb-3">Working on: {run.currentJob}</p>}
          <div className="flex items-center gap-3">
            <button className="btn-ghost text-xs border border-white/10" onClick={cancel}>Stop after this job</button>
            {(run.failed > 0 || run.fallbacks > 0) && (
              <span className="text-[11px] text-zinc-500">
                {run.failed > 0 && `${run.failed} failed`}{run.failed > 0 && run.fallbacks > 0 && ' · '}
                {run.fallbacks > 0 && `${run.fallbacks} used a template`}
              </span>
            )}
          </div>
        </div>
      ) : (
        <div>
          {run && (
            <p className={`text-xs mb-4 ${run.status === 'done' ? 'text-zinc-400' : 'text-amber-300'}`}>
              Last run {run.status === 'done' ? 'finished' : run.status}: {run.stage}
              {run.fallbacks > 0 && ` · ${run.fallbacks} used a template`}
              {run.error && ` — ${run.error}`}
              {run.finishedAt && <span className="text-zinc-600"> · {new Date(run.finishedAt).toLocaleString()}</span>}
            </p>
          )}
          {status.busy && (
            <p className="text-xs text-amber-300 mb-4">Another autopilot run is using the local AI — you can start once it finishes.</p>
          )}
          <div className="grid sm:grid-cols-3 gap-3 mb-3">
            <label className="block">
              <span className="field-label">Roles</span>
              <select className="input" value={roleMode} onChange={e => setRoleMode(e.target.value as any)}>
                <option value="tech">Tech &amp; internships</option>
                <option value="all">All jobs</option>
                <option value="custom">Custom keywords…</option>
              </select>
            </label>
            <label className="block">
              <span className="field-label">How many</span>
              <select className="input" value={opts.limit} onChange={e => setOpts({ ...opts, limit: Number(e.target.value) })}>
                {LIMITS.map(o => <option key={o.v} value={o.v}>{o.v === 0 ? `${o.l} (max ${status.maxJobs})` : o.l}</option>)}
              </select>
            </label>
            <label className="block">
              <span className="field-label">Skill match</span>
              <select className="input" value={opts.minMatch} onChange={e => setOpts({ ...opts, minMatch: Number(e.target.value) })}>
                {MATCHES.map(o => <option key={o.v} value={o.v}>{o.l}</option>)}
              </select>
            </label>
          </div>
          {roleMode === 'custom' && (
            <label className="block mb-3">
              <span className="field-label">Title keywords (comma-separated)</span>
              <input className="input" placeholder="intern, react, frontend" value={customRoles}
                onChange={e => setCustomRoles(e.target.value)} maxLength={500} />
            </label>
          )}
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 mb-4 text-xs text-zinc-400">
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={opts.refreshJobs} onChange={e => setOpts({ ...opts, refreshJobs: e.target.checked })} />
              Fetch fresh jobs first
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={opts.replaceDrafts} onChange={e => setOpts({ ...opts, replaceDrafts: e.target.checked })} />
              Replace my unsent drafts
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button className="btn-primary text-sm" onClick={start} disabled={submitting || status.busy}>
              {submitting ? 'Starting…' : 'Start autopilot'}
            </button>
            <span className="text-[11px] text-zinc-600">Each application takes about 1–2 minutes on the local AI.</span>
          </div>
        </div>
      )}

      {actionError && <p className="mt-3 text-xs text-red-400" role="alert">{actionError}</p>}

      {!!run?.log.length && (
        <details className="mt-4 border-t border-white/[0.06] pt-3" open={running}>
          <summary className="text-xs text-zinc-500 cursor-pointer select-none">
            Recent results ({run.done} prepared{run.failed ? `, ${run.failed} failed` : ''}{run.skipped ? `, ${run.skipped} already prepared` : ''})
          </summary>
          <ul className="mt-2 space-y-1">
            {run.log.slice(0, 12).map((l, i) => (
              <li key={`${l.title}-${i}`} className="flex items-center gap-2 text-xs">
                <span className={l.ok ? (l.note ? 'text-amber-300' : 'text-emerald-400') : 'text-red-400'}>{l.ok ? '✓' : '✗'}</span>
                {l.applicationId
                  ? <Link to={`/applications/${l.applicationId}`} className="flex-1 truncate text-zinc-300 hover:text-accent">{l.title} — {l.company}</Link>
                  : <span className="flex-1 truncate text-zinc-400">{l.title} — {l.company}</span>}
                {l.note && <span className="text-zinc-500 truncate max-w-[40%]">{l.note}</span>}
                <span className="font-mono text-zinc-600">{l.seconds}s</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
