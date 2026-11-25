import { useEffect, useState } from 'react';
import type { ApplicationPackage, ApplicationStatus } from '../../types';
import { STATUS_OPTIONS } from '../../types';
import { api } from '../../utils/api';
import { useAppStore } from '../../store';
import CVDocument from '../cv/CVDocument';

interface Props {
  pkg: ApplicationPackage;
  onChange: (pkg: ApplicationPackage) => void;
  /** Show status selector + notes (full page) instead of the guided "submit" footer (modal). */
  manage?: boolean;
}

/**
 * Review a tailored application package: match report, tailored CV preview,
 * editable cover letter, export, and submission tracking.
 */
export default function ApplicationReview({ pkg, onChange, manage = false }: Props) {
  const upsertApplication = useAppStore(s => s.upsertApplication);
  const [tab, setTab] = useState<'cv' | 'letter'>('cv');
  const [letter, setLetter] = useState(pkg.coverLetter);
  const [notes, setNotes] = useState(pkg.notes);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [openedApply, setOpenedApply] = useState(false);

  useEffect(() => { setLetter(pkg.coverLetter); setNotes(pkg.notes); }, [pkg.id, pkg.coverLetter, pkg.notes]);

  const letterDirty = letter.trim() !== pkg.coverLetter.trim();

  const run = async (label: string, fn: () => Promise<ApplicationPackage>) => {
    setBusy(label); setError('');
    try {
      const next = await fn();
      onChange(next);
      upsertApplication(next);
    } catch (e: any) {
      setError(e.message || 'Something went wrong');
    } finally { setBusy(null); }
  };

  const saveLetter = () => run('letter', () => api.updateApplication(pkg.id, { coverLetter: letter }));
  const setStatus = (status: ApplicationStatus) => run('status', () => api.updateApplication(pkg.id, { status }));
  const regenerate = () => run('regen', () => api.prepareApplication(pkg.jobId, true));

  const copyLetter = async () => {
    try {
      await navigator.clipboard.writeText(letter);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { setError('Clipboard blocked — select the text and copy manually'); }
  };

  const openPrint = async (doc: 'cv' | 'letter') => {
    if (doc === 'letter' && letterDirty) await saveLetter();
    window.open(`/print/application/${encodeURIComponent(pkg.id)}?doc=${doc}`, '_blank', 'noopener');
  };

  const score = pkg.matchScore;
  const scoreColor = score == null ? 'text-zinc-500'
    : score >= 70 ? 'text-accent' : score >= 40 ? 'text-amber-400' : 'text-red-400';

  return (
    <div className="flex flex-col gap-5">
      {/* Match report */}
      <div className="glass rounded-xl p-4 flex flex-wrap gap-5 items-center">
        <div className="text-center">
          <div className={`font-display text-3xl ${scoreColor}`}>{score ?? '—'}{score != null && <span className="text-base">%</span>}</div>
          <div className="text-[10px] uppercase tracking-wider text-zinc-500">Skill match</div>
        </div>
        <div className="flex-1 min-w-[220px] space-y-2 text-xs">
          {pkg.matchedKeywords.length > 0 && (
            <div className="flex flex-wrap gap-1 items-center">
              <span className="text-zinc-500 mr-1">You have:</span>
              {pkg.matchedKeywords.map(k => <span key={k} className="tag text-accent border-accent/30">{k}</span>)}
            </div>
          )}
          {pkg.missingKeywords.length > 0 && (
            <div className="flex flex-wrap gap-1 items-center">
              <span className="text-zinc-500 mr-1">Job mentions:</span>
              {pkg.missingKeywords.map(k => <span key={k} className="tag">{k}</span>)}
            </div>
          )}
          <p className="text-zinc-600">
            {pkg.aiGenerated ? 'Tailored with AI from your CV — nothing was invented. Review before sending.'
              : 'AI was unavailable, so your CV was tailored by keyword ranking. You can regenerate later.'}
          </p>
        </div>
        <button className="btn-ghost text-xs border border-white/10" onClick={regenerate} disabled={!!busy}>
          {busy === 'regen' ? 'Regenerating…' : '↻ Regenerate'}
        </button>
      </div>

      {/* Tabs */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex gap-1 p-1 bg-white/5 rounded-lg">
          {([['cv', 'Tailored CV'], ['letter', 'Cover letter']] as const).map(([k, label]) => (
            <button key={k} onClick={() => setTab(k)}
              className={`px-3 py-1.5 text-sm rounded-md transition-all ${tab === k ? 'bg-white/10 text-white' : 'text-zinc-500 hover:text-zinc-300'}`}>
              {label}
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          {tab === 'cv' ? (
            <button className="btn-ghost text-xs border border-white/10" onClick={() => openPrint('cv')} disabled={!pkg.cv}>
              ⬇ CV as PDF
            </button>
          ) : (
            <>
              <button className="btn-ghost text-xs border border-white/10" onClick={copyLetter}>{copied ? '✓ Copied' : 'Copy'}</button>
              <button className="btn-ghost text-xs border border-white/10" onClick={() => openPrint('letter')}>⬇ PDF</button>
            </>
          )}
        </div>
      </div>

      {tab === 'cv' ? (
        pkg.cv ? (
          <div className="rounded-xl overflow-auto max-h-[60vh] border border-white/10">
            <CVDocument cv={pkg.cv} highlight={pkg.matchedKeywords} />
          </div>
        ) : (
          <pre className="glass rounded-xl p-4 text-xs whitespace-pre-wrap text-zinc-300 max-h-[60vh] overflow-auto">
            {pkg.legacyResume || 'No tailored CV for this application — click Regenerate.'}
          </pre>
        )
      ) : (
        <div>
          <textarea className="input min-h-[320px] leading-relaxed" value={letter} maxLength={10000}
            onChange={e => setLetter(e.target.value)} />
          <div className="flex items-center justify-end gap-3 mt-2">
            {letterDirty && <span className="text-xs text-amber-400">Unsaved edits</span>}
            <button className="btn-primary text-xs py-1.5" disabled={!letterDirty || !!busy} onClick={saveLetter}>
              {busy === 'letter' ? 'Saving…' : 'Save letter'}
            </button>
          </div>
        </div>
      )}

      {error && <p className="text-sm text-red-400 bg-red-400/10 border border-red-400/20 px-3 py-2 rounded-lg">{error}</p>}

      {manage ? (
        <div className="glass rounded-xl p-4 grid sm:grid-cols-[200px_1fr] gap-4">
          <div>
            <label className="field-label">Status</label>
            <select className="input" value={pkg.status === 'pending' ? 'draft' : pkg.status} disabled={!!busy}
              onChange={e => setStatus(e.target.value as ApplicationStatus)}>
              {STATUS_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
              {pkg.status === 'failed' && <option value="failed">Failed (agent)</option>}
            </select>
            <a href={pkg.applyUrl} target="_blank" rel="noopener noreferrer" className="btn-ghost text-xs mt-3 inline-block border border-white/10">
              Application page ↗
            </a>
          </div>
          <div>
            <label className="field-label">Notes</label>
            <textarea className="input min-h-[80px] text-sm" maxLength={5000} value={notes}
              placeholder="Recruiter name, interview dates, salary discussed…"
              onChange={e => setNotes(e.target.value)}
              onBlur={() => notes !== pkg.notes && run('notes', () => api.updateApplication(pkg.id, { notes }))} />
          </div>
        </div>
      ) : pkg.status === 'draft' || pkg.status === 'pending' ? (
        <div className="glass rounded-xl p-4">
          <p className="text-sm text-zinc-300 mb-3">Send it</p>
          <ol className="text-xs text-zinc-500 space-y-1 mb-4 list-decimal list-inside">
            <li>Download your tailored CV and copy the cover letter.</li>
            <li>Open the employer's application page and submit.</li>
            <li>Come back and mark it as applied so it's tracked.</li>
          </ol>
          <div className="flex flex-wrap gap-2">
            <a href={pkg.applyUrl} target="_blank" rel="noopener noreferrer" onClick={() => setOpenedApply(true)}
              className={openedApply ? 'btn-ghost text-sm border border-white/10' : 'btn-primary text-sm'}>
              Open application page ↗
            </a>
            <button className={openedApply ? 'btn-primary text-sm' : 'btn-ghost text-sm border border-white/10'}
              disabled={!!busy} onClick={() => setStatus('applied')}>
              {busy === 'status' ? 'Saving…' : '✓ I submitted it'}
            </button>
          </div>
        </div>
      ) : (
        <p className="text-sm text-accent">
          ✓ Marked as {pkg.status}{pkg.submittedAt ? ` on ${new Date(pkg.submittedAt).toLocaleDateString()}` : ''}. Track it from your dashboard.
        </p>
      )}
    </div>
  );
}
