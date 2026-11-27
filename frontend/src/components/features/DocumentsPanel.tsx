import { useEffect, useRef, useState } from 'react';
import { api } from '../../utils/api';
import type { DocumentKind, UserDocument } from '../../types';

const MAX_BYTES = 5 * 1024 * 1024;
const ACCEPT = '.pdf,.docx,.txt,.md,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,text/markdown';

const SLOTS: { kind: DocumentKind; title: string; help: string }[] = [
  { kind: 'cv', title: 'Your CV', help: 'The AI uses it as extra facts about you when tailoring each application.' },
  { kind: 'cover_letter', title: 'Your cover letter', help: 'The AI writes new letters in your voice and reuses what\'s true — never the old company.' },
];

const fmtSize = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/**
 * Upload your own CV and cover letter. Files are stored on the RushApply server (not in the
 * browser) and their text is given to the AI whenever an application is prepared.
 */
export default function DocumentsPanel({ onUseCvText }: { onUseCvText?: (text: string) => void }) {
  const [docs, setDocs] = useState<UserDocument[] | null>(null);
  const [error, setError] = useState('');

  const load = async () => {
    try { setDocs(await api.listDocuments()); setError(''); }
    catch (e: any) { setError(e.message || 'Could not load your documents'); setDocs([]); }
  };
  useEffect(() => { load(); }, []);

  return (
    <section className="glass rounded-xl p-5 mb-6" aria-labelledby="docs-title">
      <h2 id="docs-title" className="text-sm text-zinc-200 mb-0.5">Your documents</h2>
      <p className="text-xs text-zinc-500 mb-4">
        Upload the CV and cover letter you already use (PDF, Word .docx or text, up to 5 MB). They're saved on the
        RushApply server and used by the AI for every application it prepares, including Autopilot.
      </p>
      {error && <p className="text-xs text-red-400 mb-3" role="alert">{error}</p>}
      <div className="grid sm:grid-cols-2 gap-3">
        {SLOTS.map(slot => (
          <Slot key={slot.kind} {...slot} doc={docs?.find(d => d.kind === slot.kind)} loading={!docs}
            onChange={load} onUseText={slot.kind === 'cv' ? onUseCvText : undefined} />
        ))}
      </div>
    </section>
  );
}

function Slot({ kind, title, help, doc, loading, onChange, onUseText }: {
  kind: DocumentKind; title: string; help: string; doc?: UserDocument; loading: boolean;
  onChange: () => void; onUseText?: (text: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<'' | 'upload' | 'delete' | 'text'>('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [dragging, setDragging] = useState(false);

  const upload = async (file?: File | null) => {
    if (!file) return;
    setMsg(null);
    if (file.size > MAX_BYTES) { setMsg({ ok: false, text: 'That file is over 5 MB' }); return; }
    setBusy('upload');
    try {
      const d = await api.uploadDocument(kind, file);
      setMsg({ ok: true, text: `Saved — ${d.textLength.toLocaleString()} characters of text read` });
      onChange();
    } catch (e: any) {
      setMsg({ ok: false, text: e.message || 'Upload failed' });
    } finally {
      setBusy('');
      if (input.current) input.current.value = '';
    }
  };

  const remove = async () => {
    if (!window.confirm(`Delete your uploaded ${title.toLowerCase().replace('your ', '')}?`)) return;
    setBusy('delete'); setMsg(null);
    try { await api.deleteDocument(kind); onChange(); }
    catch (e: any) { setMsg({ ok: false, text: e.message || 'Could not delete' }); }
    finally { setBusy(''); }
  };

  const useText = async () => {
    if (!onUseText) return;
    setBusy('text'); setMsg(null);
    try { onUseText((await api.getDocumentText(kind)).text); }
    catch (e: any) { setMsg({ ok: false, text: e.message || 'Could not read the text' }); }
    finally { setBusy(''); }
  };

  return (
    <div
      className={`rounded-lg border p-4 transition-colors ${dragging ? 'border-accent bg-accent/5' : 'border-white/10'}`}
      onDragOver={e => { e.preventDefault(); setDragging(true); }}
      onDragLeave={() => setDragging(false)}
      onDrop={e => { e.preventDefault(); setDragging(false); upload(e.dataTransfer.files?.[0]); }}
    >
      <p className="text-sm text-white">{title}</p>
      <p className="text-[11px] text-zinc-500 mb-3">{help}</p>

      {loading ? (
        <div className="h-9 rounded bg-white/5 animate-pulse" />
      ) : doc ? (
        <div className="mb-3">
          <a href={api.documentFileUrl(kind)} className="text-xs text-accent hover:underline break-all" title="Download">
            {doc.filename}
          </a>
          <p className="text-[11px] text-zinc-600 font-mono">
            {fmtSize(doc.size)} · {new Date(doc.uploadedAt).toLocaleDateString()}
          </p>
        </div>
      ) : (
        <p className="text-xs text-zinc-600 mb-3">Nothing uploaded — drop a file here or choose one.</p>
      )}

      <input ref={input} type="file" accept={ACCEPT} className="hidden" aria-label={`Upload ${title}`}
        onChange={e => upload(e.target.files?.[0])} />
      <div className="flex flex-wrap gap-2">
        <button className="btn-primary text-xs py-1.5" disabled={!!busy || loading} onClick={() => input.current?.click()}>
          {busy === 'upload' ? 'Uploading…' : doc ? 'Replace' : 'Upload'}
        </button>
        {doc && onUseText && (
          <button className="btn-ghost text-xs py-1.5 border border-white/10" disabled={!!busy} onClick={useText}
            title="Pull skills, phone and summary from it into the form below">
            {busy === 'text' ? 'Reading…' : 'Fill CV from it'}
          </button>
        )}
        {doc && (
          <button className="btn-ghost text-xs py-1.5 text-zinc-500 hover:text-red-400" disabled={!!busy} onClick={remove}>
            {busy === 'delete' ? 'Deleting…' : 'Delete'}
          </button>
        )}
      </div>
      {msg && <p className={`mt-2 text-[11px] ${msg.ok ? 'text-emerald-400' : 'text-red-400'}`} role="status">{msg.text}</p>}
    </div>
  );
}
