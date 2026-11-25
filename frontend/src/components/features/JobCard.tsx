import { motion, AnimatePresence } from 'framer-motion';
import { useState } from 'react';
import type { Job } from '../../types';
import { useAuthStore, useAppStore } from '../../store';
import ApplyModal from './ApplyModal';

interface Props { job: Job; index: number; }

const SOURCE_COLORS: Record<string, string> = {
  remoteok:       'text-emerald-400 bg-emerald-400/10 border-emerald-400/20',
  wwr:            'text-sky-400 bg-sky-400/10 border-sky-400/20',
  remotive:       'text-violet-400 bg-violet-400/10 border-violet-400/20',
  jobicy:         'text-amber-400 bg-amber-400/10 border-amber-400/20',
  arbeitnow:      'text-rose-400 bg-rose-400/10 border-rose-400/20',
  himalayas:      'text-teal-400 bg-teal-400/10 border-teal-400/20',
  default:        'text-zinc-400 bg-zinc-400/10 border-zinc-400/20',
};

/** Format salary range as human-readable string */
function formatSalary(min: number | null, max: number | null, currency = 'USD'): string | null {
  if (!min && !max) return null;
  const sym = currency === 'EUR' ? '€' : currency === 'GBP' ? '£' : '$';
  const fmt = (n: number) => n >= 1000 ? `${sym}${(n / 1000).toFixed(0)}k` : `${sym}${n}`;
  if (min && max) return `${fmt(min)} – ${fmt(max)}`;
  if (min) return `${fmt(min)}+`;
  if (max) return `up to ${fmt(max)}`;
  return null;
}

function timeAgo(dateStr: string): string {
  if (!dateStr) return '';
  const h = Math.floor((Date.now() - new Date(dateStr).getTime()) / 3_600_000);
  if (h < 1) return 'just now';
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

/** Applications past draft/pending have been sent — their jobs drop out of the feed. */
export const isSubmitted = (status?: string) => !!status && status !== 'draft' && status !== 'pending';

export default function JobCard({ job, index }: Props) {
  const { user } = useAuthStore();
  const setAuthOpen = useAppStore(s => s.setAuthOpen);
  const existing = useAppStore(s => s.applications.find(a => a.jobId === job.id));
  const [applyOpen, setApplyOpen] = useState(false);

  const tags: string[] = Array.isArray(job.tags) ? job.tags : (() => { try { return JSON.parse(job.tags || '[]'); } catch { return []; } })();
  const salary = formatSalary(job.salaryMin ?? null, job.salaryMax ?? null, job.salaryCurrency);
  const srcColor = SOURCE_COLORS[job.source?.split('-')[0]] || SOURCE_COLORS.default;
  const applyUrl = job.applyUrl || job.url;

  const handleApply = () => {
    if (!user) { setAuthOpen(true); return; }
    setApplyOpen(true);
  };

  // Once submitted, the job leaves the feed — but keep the card (and its open
  // modal) until the user closes the modal, so they see the confirmation.
  if (user && isSubmitted(existing?.status) && !applyOpen) return null;

  return (
    <>
    <motion.div
      className="glass rounded-xl p-5 hover:border-white/15 transition-colors duration-200 group flex flex-col gap-3"
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: index * 0.04, duration: 0.35 }}
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <h3 className="font-medium text-white group-hover:text-accent transition-colors truncate leading-snug">
            {job.title}
          </h3>
          <p className="text-sm text-zinc-400 mt-0.5 truncate">{job.company}</p>
        </div>
        <span className={`text-[10px] font-mono px-2 py-0.5 rounded-full border shrink-0 ${srcColor}`}>
          {job.source?.replace(/-gh|-lv|-direct/, '')}
        </span>
      </div>

      {/* Meta row — location + salary */}
      <div className="flex items-center gap-3 flex-wrap text-xs">
        {/* Location */}
        <span className="flex items-center gap-1 text-zinc-400">
          <span aria-hidden>📍</span>
          {job.location || 'Remote'}
        </span>

        {/* Remote badge */}
        {job.isRemote && job.location !== 'Remote' && (
          <span className="tag text-accent border-accent/20 text-[10px]">remote ✓</span>
        )}

        {/* Salary */}
        {salary && (
          <span className="flex items-center gap-1 text-accent font-mono">
            {salary}
          </span>
        )}
      </div>

      {/* Description snippet */}
      {job.description && (
        <p className="text-xs text-zinc-500 leading-relaxed line-clamp-2">{job.description}</p>
      )}

      {/* Tags */}
      {tags.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {tags.slice(0, 5).map((tag: string) => (
            <span key={tag} className="tag text-[10px]">{tag}</span>
          ))}
          {tags.length > 5 && (
            <span className="tag text-[10px] text-zinc-600">+{tags.length - 5}</span>
          )}
        </div>
      )}

      {/* Footer */}
      <div className="flex items-center justify-between pt-2 border-t border-white/[0.05] mt-auto">
        <span className="text-[10px] text-zinc-700 font-mono">{job.postedAt ? job.postedAgo : timeAgo(job.scrapedAt)}</span>

        <div className="flex items-center gap-2">
          {/* View job link */}
          <a
            href={job.url}
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs text-zinc-500 hover:text-zinc-200 transition-colors"
            title="View listing"
          >
            Details ↗
          </a>

          {/* Direct link to the employer's form */}
          <a
            href={applyUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs btn-ghost py-1 px-2.5 border border-white/10 hover:border-white/20"
            title="Go straight to the employer's application page"
          >
            Direct ↗
          </a>

          {/* RushApply: tailored CV + cover letter + tracking */}
          {existing ? (
            <button onClick={handleApply} className="text-xs font-mono text-accent hover:underline px-2">
              ✓ {existing.status === 'draft' || existing.status === 'pending' ? 'Drafted' : existing.status}
            </button>
          ) : (
            <button
              onClick={handleApply}
              className="text-xs btn-primary py-1.5 px-3 flex items-center gap-1"
              title="Tailor your CV and cover letter to this job"
            >
              ⚡ Apply
            </button>
          )}
        </div>
      </div>
    </motion.div>
    <AnimatePresence>
      {applyOpen && <ApplyModal job={job} onClose={() => setApplyOpen(false)} />}
    </AnimatePresence>
    </>
  );
}
