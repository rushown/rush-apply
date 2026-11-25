import { useEffect, useState } from 'react';
import { useParams, useSearchParams, Link } from 'react-router-dom';
import { useAuthStore } from '../store';
import { api } from '../utils/api';
import type { ApplicationPackage, CV } from '../types';
import CVDocument, { cvFromUser } from '../components/cv/CVDocument';

/**
 * Standalone print view (no app chrome). The browser's "Save as PDF" produces
 * a clean, text-based (ATS-readable) A4 PDF — no PDF library needed.
 *
 *   /print/cv                               master CV
 *   /print/application/:id?doc=cv|letter    tailored CV or cover letter
 */
export default function PrintView({ kind }: { kind: 'profile' | 'application' }) {
  const { id } = useParams();
  const [params] = useSearchParams();
  const doc = params.get('doc') === 'letter' ? 'letter' : 'cv';
  const { user, ready, fetchProfile } = useAuthStore();
  const [pkg, setPkg] = useState<ApplicationPackage | null>(null);
  const [error, setError] = useState('');

  useEffect(() => { if (kind === 'profile') fetchProfile(); }, [kind, fetchProfile]);

  useEffect(() => {
    if (kind !== 'application' || !id) return;
    api.getApplication(id).then(setPkg).catch(e => setError(e.message || 'Could not load application'));
  }, [kind, id]);

  const cv: CV | null = kind === 'profile' ? (user && ready ? cvFromUser(user) : null) : pkg?.cv ?? null;
  const loaded = kind === 'profile' ? !!cv : !!pkg;

  // Name the PDF sensibly: "Jane_Doe_CV_Acme.pdf"
  useEffect(() => {
    if (!loaded) return;
    const name = (cv?.fullName || user?.fullName || 'CV').replace(/\s+/g, '_');
    const company = pkg?.company ? `_${pkg.company.replace(/[^\w]+/g, '_')}` : '';
    const prev = document.title;
    document.title = `${name}_${doc === 'letter' ? 'Cover_Letter' : 'CV'}${company}`;
    const t = setTimeout(() => window.print(), 400);
    return () => { clearTimeout(t); document.title = prev; };
  }, [loaded]); // eslint-disable-line react-hooks/exhaustive-deps

  if (ready && !user) {
    return <Centered>Please <Link to="/" className="text-accent underline">sign in</Link> to view this document.</Centered>;
  }
  if (error) return <Centered>{error}</Centered>;
  if (!loaded) return <Centered>Preparing document…</Centered>;

  return (
    <div className="min-h-screen bg-zinc-200 print:bg-white py-8 print:py-0">
      <div className="no-print max-w-[820px] mx-auto mb-4 px-4 flex items-center justify-between text-sm text-zinc-700">
        <span>In the print dialog choose <strong>“Save as PDF”</strong>.</span>
        <button onClick={() => window.print()} className="px-4 py-2 rounded-lg bg-zinc-900 text-white">Save as PDF</button>
      </div>
      <div className="shadow-xl print:shadow-none max-w-[820px] mx-auto">
        {doc === 'letter' && pkg
          ? <div className="letter-paper">{pkg.coverLetter}</div>
          : cv ? <CVDocument cv={cv} /> : <div className="letter-paper">{pkg?.legacyResume || 'No CV available.'}</div>}
      </div>
    </div>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="min-h-screen flex items-center justify-center text-zinc-400 text-sm">{children}</div>;
}
