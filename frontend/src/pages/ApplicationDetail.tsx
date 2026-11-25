import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../utils/api';
import { useAppStore } from '../store';
import type { ApplicationPackage } from '../types';
import ApplicationReview from '../components/features/ApplicationReview';

export default function ApplicationDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const removeApplication = useAppStore(s => s.removeApplication);
  const [pkg, setPkg] = useState<ApplicationPackage | null>(null);
  const [error, setError] = useState('');
  const [showJD, setShowJD] = useState(false);

  useEffect(() => {
    if (!id) return;
    api.getApplication(id).then(setPkg).catch(e => setError(e.message || 'Could not load application'));
  }, [id]);

  const remove = async () => {
    if (!pkg || !confirm(`Delete your application to ${pkg.company}? This can't be undone.`)) return;
    try { await removeApplication(pkg.id); navigate('/dashboard'); }
    catch (e: any) { setError(e.message); }
  };

  if (error) return (
    <div className="max-w-4xl mx-auto px-6 py-16 text-center">
      <p className="text-red-400 mb-4">{error}</p>
      <Link to="/dashboard" className="btn-ghost text-sm">← Back to dashboard</Link>
    </div>
  );
  if (!pkg) return (
    <div className="max-w-4xl mx-auto px-6 py-16 space-y-4">
      <div className="skeleton h-8 w-1/2" /><div className="skeleton h-24 w-full" /><div className="skeleton h-96 w-full" />
    </div>
  );

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-10">
      <Link to="/dashboard" className="text-xs text-zinc-500 hover:text-zinc-200">← Dashboard</Link>
      <div className="flex flex-wrap items-start justify-between gap-4 mt-3 mb-6">
        <div className="min-w-0">
          <h1 className="font-display text-2xl text-white">{pkg.title}</h1>
          <p className="text-zinc-400 text-sm">{pkg.company}{pkg.location ? ` · ${pkg.location}` : ''}</p>
          <p className="text-xs text-zinc-600 mt-1 font-mono">
            Prepared {new Date(pkg.appliedAt).toLocaleDateString()}
            {pkg.submittedAt && <> · Submitted {new Date(pkg.submittedAt).toLocaleDateString()}</>}
          </p>
        </div>
        <div className="flex gap-2">
          {pkg.job.description && (
            <button className="btn-ghost text-xs border border-white/10" onClick={() => setShowJD(v => !v)}>
              {showJD ? 'Hide' : 'Show'} job description
            </button>
          )}
          <button className="btn-ghost text-xs border border-white/10 hover:text-red-400" onClick={remove}>Delete</button>
        </div>
      </div>
      {showJD && (
        <div className="glass rounded-xl p-4 mb-6 text-xs text-zinc-400 whitespace-pre-wrap max-h-72 overflow-auto leading-relaxed">
          {pkg.job.description}
        </div>
      )}
      <ApplicationReview pkg={pkg} onChange={setPkg} manage />
    </div>
  );
}
