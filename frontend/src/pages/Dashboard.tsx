import { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { Link, useNavigate } from 'react-router-dom';
import { useAuthStore, useAppStore } from '../store';
import { StatCardSkeleton } from '../components/ui/Skeletons';
import AutopilotPanel from '../components/features/AutopilotPanel';
import { STATUS_OPTIONS, type ApplicationStatus } from '../types';

const STATUS_COLORS: Record<string, string> = {
  draft:        'text-zinc-300 bg-zinc-400/10 border-zinc-400/20',
  pending:      'text-zinc-300 bg-zinc-400/10 border-zinc-400/20',
  applied:      'text-blue-400 bg-blue-400/10 border-blue-400/20',
  interviewing: 'text-accent bg-accent/10 border-accent/20',
  offer:        'text-emerald-400 bg-emerald-400/10 border-emerald-400/20',
  rejected:     'text-red-400 bg-red-400/10 border-red-400/20',
  withdrawn:    'text-zinc-500 bg-zinc-500/10 border-zinc-500/20',
  failed:       'text-red-400 bg-red-400/10 border-red-400/20',
};

const FILTERS: { key: string; label: string; match: (s: ApplicationStatus) => boolean }[] = [
  { key: 'all', label: 'All', match: () => true },
  { key: 'draft', label: 'To send', match: s => s === 'draft' || s === 'pending' },
  { key: 'applied', label: 'Applied', match: s => s === 'applied' },
  { key: 'interviewing', label: 'Interviewing', match: s => s === 'interviewing' },
  { key: 'closed', label: 'Closed', match: s => ['offer', 'rejected', 'withdrawn', 'failed'].includes(s) },
];

export default function Dashboard() {
  const { user } = useAuthStore();
  const { applications, applicationsLoaded, fetchApplications, setApplicationStatus } = useAppStore();
  const navigate = useNavigate();
  const [filter, setFilter] = useState('all');
  const [error, setError] = useState('');

  useEffect(() => { fetchApplications(); }, [fetchApplications]);

  const visible = useMemo(() => {
    const f = FILTERS.find(x => x.key === filter) || FILTERS[0];
    return applications.filter(a => f.match(a.status));
  }, [applications, filter]);

  if (!user) return null;

  const stats = {
    toSend: applications.filter(a => a.status === 'draft' || a.status === 'pending').length,
    applied: applications.filter(a => ['applied', 'interviewing', 'offer', 'rejected'].includes(a.status)).length,
    interviewing: applications.filter(a => a.status === 'interviewing').length,
    offers: applications.filter(a => a.status === 'offer').length,
  };

  const changeStatus = async (id: string, status: ApplicationStatus) => {
    setError('');
    try { await setApplicationStatus(id, status); }
    catch (e: any) { setError(e.message || 'Could not update status'); }
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-12">
      <motion.div className="mb-8 flex flex-wrap items-end justify-between gap-4" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }}>
        <div>
          <h1 className="font-display text-3xl text-white mb-1">
            Good to see you{user.fullName ? `, ${user.fullName.split(' ')[0]}` : ''}
          </h1>
          <p className="text-zinc-500 text-sm">Track every application from draft to offer.</p>
        </div>
        <div className="flex gap-2">
          <Link to="/resume" className="btn-ghost text-sm border border-white/10">Edit CV</Link>
          <Link to="/" className="btn-primary text-sm">+ Find jobs</Link>
        </div>
      </motion.div>

      {!!user.gaps?.length && (
        <div className="mb-8 rounded-xl border border-amber-400/20 bg-amber-400/5 p-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-amber-200">
            Your CV needs {user.gaps.join(', ')} before RushApply can tailor applications.
          </p>
          <Link to="/resume" className="btn-primary text-xs py-1.5">Complete CV</Link>
        </div>
      )}

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-10">
        {!applicationsLoaded
          ? Array.from({ length: 4 }).map((_, i) => <StatCardSkeleton key={i} />)
          : [
            { label: 'To send', value: stats.toSend, icon: '◌' },
            { label: 'Applied', value: stats.applied, icon: '◉' },
            { label: 'Interviewing', value: stats.interviewing, icon: '◎' },
            { label: 'Offers', value: stats.offers, icon: '◆' },
          ].map((stat, i) => (
            <motion.div key={stat.label} className="glass rounded-xl p-5"
              initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.06 }}>
              <div className="flex items-center justify-between mb-2">
                <span className="text-zinc-600 text-xs uppercase tracking-widest">{stat.label}</span>
                <span className="text-accent text-sm">{stat.icon}</span>
              </div>
              <div className="font-display text-3xl text-white">{stat.value}</div>
            </motion.div>
          ))}
      </div>

      {!user.gaps?.length && <AutopilotPanel onProgress={fetchApplications} />}

      <div className="glass rounded-xl overflow-hidden">
        <div className="px-5 py-3 border-b border-white/[0.06] flex flex-wrap items-center gap-1">
          {FILTERS.map(f => (
            <button key={f.key} onClick={() => setFilter(f.key)}
              className={`px-3 py-1 rounded-full text-xs border transition-all ${filter === f.key
                ? 'bg-white/10 text-white border-white/20' : 'text-zinc-500 border-transparent hover:text-zinc-300'}`}>
              {f.label}
            </button>
          ))}
        </div>

        {error && <p className="px-5 py-2 text-xs text-red-400 border-b border-white/[0.06]">{error}</p>}

        {applicationsLoaded && visible.length === 0 ? (
          <div className="py-20 text-center text-zinc-600">
            <div className="text-4xl mb-3">◌</div>
            <p className="font-mono text-sm">{applications.length ? 'Nothing in this view.' : 'No applications yet.'}</p>
            {!applications.length && <button className="btn-primary mt-4 text-sm" onClick={() => navigate('/')}>Browse jobs</button>}
          </div>
        ) : (
          <div className="divide-y divide-white/[0.04]">
            {visible.map((app) => (
              <div key={app.id} className="px-5 py-4 flex flex-wrap sm:flex-nowrap items-center gap-3 sm:gap-4 hover:bg-white/[0.02] transition-colors">
                <Link to={`/applications/${app.id}`} className="flex-1 min-w-0 group">
                  <p className="text-sm text-white truncate group-hover:text-accent transition-colors">{app.title}</p>
                  <p className="text-xs text-zinc-500 truncate">{app.company}{app.location ? ` · ${app.location}` : ''}</p>
                </Link>
                {app.matchScore != null && (
                  <span className="text-[11px] font-mono text-zinc-500" title="Skill match">{app.matchScore}% match</span>
                )}
                <select
                  aria-label={`Status for ${app.title}`}
                  value={app.status === 'pending' ? 'draft' : app.status}
                  onChange={e => changeStatus(app.id, e.target.value as ApplicationStatus)}
                  className={`text-xs px-2 py-1 rounded-full border bg-transparent focus:outline-none cursor-pointer ${STATUS_COLORS[app.status] || STATUS_COLORS.draft}`}
                >
                  {STATUS_OPTIONS.map(o => <option key={o.value} value={o.value} className="bg-surface-900 text-zinc-200">{o.label}</option>)}
                  {app.status === 'failed' && <option value="failed" className="bg-surface-900">Failed</option>}
                </select>
                <span className="text-xs text-zinc-600 font-mono whitespace-nowrap">
                  {new Date(app.submittedAt || app.appliedAt).toLocaleDateString()}
                </span>
                <a href={app.applyUrl || app.url} target="_blank" rel="noopener noreferrer"
                  className="text-xs text-zinc-600 hover:text-zinc-300 transition-colors" title="Open job posting">↗</a>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
