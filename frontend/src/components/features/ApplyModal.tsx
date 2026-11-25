import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'framer-motion';
import { Link } from 'react-router-dom';
import type { ApplicationPackage, Job } from '../../types';
import { api, ApiError } from '../../utils/api';
import { useAppStore, useAuthStore } from '../../store';
import ApplicationReview from './ApplicationReview';

const STEPS = ['Matching your skills to the job…', 'Tailoring your CV…', 'Writing your cover letter…', 'Almost there…'];

export default function ApplyModal({ job, onClose }: { job: Job; onClose: () => void }) {
  const user = useAuthStore(s => s.user);
  const upsertApplication = useAppStore(s => s.upsertApplication);
  const [pkg, setPkg] = useState<ApplicationPackage | null>(null);
  const [error, setError] = useState('');
  const [gaps, setGaps] = useState<string[]>(user?.gaps || []);
  const [step, setStep] = useState(0);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = ''; };
  }, [onClose]);

  useEffect(() => {
    if (gaps.length) return;
    let cancelled = false;
    const timer = setInterval(() => setStep(s => Math.min(s + 1, STEPS.length - 1)), 4000);
    api.prepareApplication(job.id)
      .then(p => { if (!cancelled) { setPkg(p); upsertApplication(p); } })
      .catch((e: unknown) => {
        if (cancelled) return;
        if (e instanceof ApiError && e.status === 422 && Array.isArray(e.data.gaps)) setGaps(e.data.gaps);
        else setError(e instanceof Error ? e.message : 'Could not prepare this application');
      })
      .finally(() => clearInterval(timer));
    return () => { cancelled = true; clearInterval(timer); };
  }, [job.id, gaps.length, attempt, upsertApplication]);

  // Portal: ancestors with backdrop-filter/transform would otherwise trap `position: fixed`
  return createPortal(
    <motion.div className="fixed inset-0 z-50 flex items-stretch justify-end"
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose}
      role="dialog" aria-modal="true" aria-label={`Apply to ${job.title}`}>
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" />
      <motion.div
        className="relative h-full w-full max-w-3xl glass-strong bg-surface-950/95 border-l border-white/10 overflow-y-auto"
        initial={{ x: '100%' }} animate={{ x: 0 }} exit={{ x: '100%' }}
        transition={{ type: 'spring', damping: 30, stiffness: 300 }}
        onClick={e => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 bg-surface-950/90 backdrop-blur border-b border-white/[0.06] px-6 py-4 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="text-[11px] uppercase tracking-wider text-zinc-500">Apply</p>
            <h2 className="text-white font-medium truncate">{job.title}</h2>
            <p className="text-sm text-zinc-400 truncate">{job.company}{job.location ? ` · ${job.location}` : ''}</p>
          </div>
          <button onClick={onClose} className="text-zinc-500 hover:text-white text-2xl leading-none" aria-label="Close">×</button>
        </div>

        <div className="p-6">
          {gaps.length > 0 ? (
            <div className="glass rounded-xl p-6 text-center">
              <div className="text-3xl mb-3">📝</div>
              <p className="text-white mb-1">Finish your CV first</p>
              <p className="text-sm text-zinc-500 mb-5">
                We tailor applications from your CV. It still needs: <span className="text-amber-400">{gaps.join(', ')}</span>.
              </p>
              <Link to="/resume" onClick={onClose} className="btn-primary text-sm">Open CV Builder</Link>
            </div>
          ) : error ? (
            <div className="glass rounded-xl p-6 text-center">
              <p className="text-red-400 mb-4">{error}</p>
              <div className="flex justify-center gap-2">
                <button className="btn-primary text-sm" onClick={() => { setError(''); setStep(0); setAttempt(a => a + 1); }}>Try again</button>
                <a href={job.applyUrl || job.url} target="_blank" rel="noopener noreferrer" className="btn-ghost text-sm border border-white/10">Apply directly ↗</a>
              </div>
            </div>
          ) : !pkg ? (
            <div className="py-16 flex flex-col items-center gap-4">
              <span className="w-8 h-8 border-2 border-accent/30 border-t-accent rounded-full animate-spin" />
              <p className="text-sm text-zinc-400" aria-live="polite">{STEPS[step]}</p>
              <p className="text-xs text-zinc-600">This can take up to a minute.</p>
            </div>
          ) : (
            <>
              <ApplicationReview pkg={pkg} onChange={setPkg} />
              <div className="mt-6 text-center">
                <Link to={`/applications/${pkg.id}`} onClick={onClose} className="text-xs text-zinc-500 hover:text-zinc-200">
                  Open full application page →
                </Link>
              </div>
            </>
          )}
        </div>
      </motion.div>
    </motion.div>,
    document.body,
  );
}
