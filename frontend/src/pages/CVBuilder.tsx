import { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Link } from 'react-router-dom';
import { useAuthStore } from '../store';
import type { CV, Education, Experience, Project } from '../types';
import CVDocument, { cvFromUser } from '../components/cv/CVDocument';
import DocumentsPanel from '../components/features/DocumentsPanel';

const emptyExp: Experience = { company: '', role: '', location: '', start: '', end: '', bullets: [] };
const emptyEdu: Education = { school: '', degree: '', field: '', year: '' };
const emptyProject: Project = { name: '', url: '', description: '' };

/** Remove blank list entries before preview/save. */
function clean(cv: CV): CV {
  return {
    ...cv,
    experience: cv.experience
      .map(e => ({ ...e, bullets: e.bullets.map(b => b.trim()).filter(Boolean) }))
      .filter(e => e.company.trim() || e.role.trim()),
    education: cv.education.filter(e => e.school.trim() || e.degree.trim()),
    projects: cv.projects.filter(p => p.name.trim()),
    certifications: cv.certifications.map(c => c.trim()).filter(Boolean),
  };
}

export default function CVBuilder() {
  const { user, saveProfile } = useAuthStore();
  const [draft, setDraft] = useState<CV>(() => cvFromUser(user || {}));
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<{ kind: 'ok' | 'err'; msg: string } | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState({ text: '', n: 0 });
  const baseline = useRef(JSON.stringify(clean(cvFromUser(user || {}))));

  const cleaned = useMemo(() => clean(draft), [draft]);
  const dirty = JSON.stringify(cleaned) !== baseline.current;

  // Pick up fresh server data (e.g. session re-hydration) unless the user has edits in progress
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  useEffect(() => {
    if (!user || dirtyRef.current) return;
    const next = cvFromUser(user);
    baseline.current = JSON.stringify(clean(next));
    setDraft(next);
  }, [user]);

  // Warn before losing unsaved changes
  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);

  if (!user) return null;

  const set = <K extends keyof CV>(k: K, v: CV[K]) => setDraft(d => ({ ...d, [k]: v }));

  const save = async (): Promise<boolean> => {
    setSaving(true); setStatus(null);
    try {
      const { email: _email, ...payload } = cleaned;
      const saved = await saveProfile(payload);
      const next = cvFromUser(saved);
      baseline.current = JSON.stringify(clean(next));
      setDraft(next);
      setStatus({ kind: 'ok', msg: 'Saved' });
      setTimeout(() => setStatus(null), 2500);
      return true;
    } catch (e: any) {
      setStatus({ kind: 'err', msg: e.message || 'Could not save' });
      return false;
    } finally { setSaving(false); }
  };

  const downloadPdf = async () => {
    if (dirty && !(await save())) return;
    window.open('/print/cv', '_blank', 'noopener');
  };

  const gaps = [
    !cleaned.fullName && 'full name',
    !cleaned.title && 'professional title',
    cleaned.skills.length < 3 && 'at least 3 skills',
    cleaned.experience.length === 0 && cleaned.projects.length === 0 && 'work experience or a project',
  ].filter(Boolean) as string[];
  const completeness = Math.round(([
    cleaned.fullName, cleaned.title, cleaned.summary, cleaned.phone || cleaned.location,
    cleaned.skills.length >= 3, cleaned.experience.length > 0, cleaned.education.length > 0,
    cleaned.linkedin || cleaned.github || cleaned.portfolio,
  ].filter(Boolean).length / 8) * 100);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-10">
      <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }}
        className="flex flex-wrap items-end justify-between gap-4 mb-6">
        <div>
          <h1 className="font-display text-3xl text-white mb-1">CV Builder</h1>
          <p className="text-zinc-500 text-sm">
            Your master CV. When you apply to a job, RushApply tailors a copy of it to that role.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {status && (
            <span className={`text-xs ${status.kind === 'ok' ? 'text-accent' : 'text-red-400'}`}>{status.msg}</span>
          )}
          {dirty && !status && <span className="text-xs text-amber-400">Unsaved changes</span>}
          <button className="btn-ghost text-sm border border-white/10" onClick={() => setImportOpen(v => !v)}>Import text</button>
          <button className="btn-ghost text-sm border border-white/10" onClick={downloadPdf}>Download PDF</button>
          <button className="btn-primary text-sm" onClick={save} disabled={saving || !dirty}>
            {saving ? 'Saving…' : 'Save CV'}
          </button>
        </div>
      </motion.div>

      {/* Completeness */}
      <div className="glass rounded-xl p-4 mb-6 flex flex-wrap items-center gap-4">
        <div className="flex-1 min-w-[200px]">
          <div className="flex justify-between text-xs mb-1.5">
            <span className="text-zinc-400">CV strength</span>
            <span className="font-mono text-zinc-300">{completeness}%</span>
          </div>
          <div className="h-1.5 rounded-full bg-white/5 overflow-hidden">
            <div className="h-full bg-accent transition-all" style={{ width: `${completeness}%` }} />
          </div>
        </div>
        <p className="text-xs text-zinc-500">
          {gaps.length
            ? <>To start applying, add: <span className="text-amber-400">{gaps.join(', ')}</span></>
            : <>Ready to apply. <Link to="/" className="text-accent hover:underline">Find jobs →</Link></>}
        </p>
      </div>

      <DocumentsPanel onUseCvText={(text) => { setImportText(t => ({ text, n: t.n + 1 })); setImportOpen(true); }} />

      {importOpen && <ImportPanel key={importText.n} initialText={importText.text} draft={draft}
        onImport={(patch) => { setDraft(d => ({ ...d, ...patch })); setImportOpen(false); }} />}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-start">
        {/* ── Editor ── */}
        <div className="space-y-5">
          <Section title="Basics">
            <div className="grid sm:grid-cols-2 gap-3">
              <Input label="Full name" value={draft.fullName} onChange={v => set('fullName', v)} max={120} />
              <Input label="Professional title" placeholder="Senior Frontend Engineer" value={draft.title} onChange={v => set('title', v)} max={160} />
              <Input label="Email" value={user.email} onChange={() => {}} disabled hint="Account email" />
              <Input label="Phone" value={draft.phone} onChange={v => set('phone', v)} max={40} />
              <Input label="Location" placeholder="Berlin, Germany · Remote" value={draft.location} onChange={v => set('location', v)} max={120} />
              <Input label="LinkedIn" placeholder="linkedin.com/in/you" value={draft.linkedin} onChange={v => set('linkedin', v)} max={300} />
              <Input label="GitHub" placeholder="github.com/you" value={draft.github} onChange={v => set('github', v)} max={300} />
              <Input label="Portfolio / website" placeholder="you.dev" value={draft.portfolio} onChange={v => set('portfolio', v)} max={300} />
            </div>
          </Section>

          <Section title="Summary">
            <textarea className="input min-h-[96px]" maxLength={2000}
              placeholder="2–3 sentences: who you are, what you're great at, what you're looking for."
              value={draft.summary} onChange={e => set('summary', e.target.value)} />
          </Section>

          <Section title="Skills" hint="Press Enter or comma to add">
            <TagInput values={draft.skills} onChange={v => set('skills', v)} />
          </Section>

          <Section title="Experience" onAdd={() => set('experience', [...draft.experience, { ...emptyExp }])}>
            {draft.experience.length === 0 && <Empty>No experience yet.</Empty>}
            {draft.experience.map((e, i) => (
              <ListItem key={i}
                onRemove={() => set('experience', draft.experience.filter((_, j) => j !== i))}
                onUp={i > 0 ? () => set('experience', move(draft.experience, i, i - 1)) : undefined}>
                <div className="grid sm:grid-cols-2 gap-3">
                  <Input label="Role" value={e.role} onChange={v => set('experience', patchAt(draft.experience, i, { role: v }))} max={120} />
                  <Input label="Company" value={e.company} onChange={v => set('experience', patchAt(draft.experience, i, { company: v }))} max={120} />
                  <Input label="Start" placeholder="Jan 2022" value={e.start} onChange={v => set('experience', patchAt(draft.experience, i, { start: v }))} max={40} />
                  <Input label="End" placeholder="Present" value={e.end || ''} onChange={v => set('experience', patchAt(draft.experience, i, { end: v }))} max={40} />
                  <div className="sm:col-span-2">
                    <Input label="Location" value={e.location || ''} onChange={v => set('experience', patchAt(draft.experience, i, { location: v }))} max={120} />
                  </div>
                </div>
                <label className="field-label mt-3">Achievements — one per line</label>
                <textarea className="input min-h-[96px] text-xs leading-relaxed"
                  placeholder={'Cut page load time 40% by migrating to Vite\nLed a team of 4 to ship billing v2'}
                  value={e.bullets.join('\n')}
                  onChange={ev => set('experience', patchAt(draft.experience, i, { bullets: ev.target.value.split('\n').slice(0, 12) }))} />
              </ListItem>
            ))}
          </Section>

          <Section title="Projects" onAdd={() => set('projects', [...draft.projects, { ...emptyProject }])}>
            {draft.projects.length === 0 && <Empty>Optional — great if you're early in your career.</Empty>}
            {draft.projects.map((p, i) => (
              <ListItem key={i} onRemove={() => set('projects', draft.projects.filter((_, j) => j !== i))}>
                <div className="grid sm:grid-cols-2 gap-3">
                  <Input label="Name" value={p.name} onChange={v => set('projects', patchAt(draft.projects, i, { name: v }))} max={120} />
                  <Input label="Link" value={p.url || ''} onChange={v => set('projects', patchAt(draft.projects, i, { url: v }))} max={300} />
                </div>
                <label className="field-label mt-3">Description</label>
                <textarea className="input min-h-[64px] text-xs" maxLength={600} value={p.description}
                  onChange={ev => set('projects', patchAt(draft.projects, i, { description: ev.target.value }))} />
              </ListItem>
            ))}
          </Section>

          <Section title="Education" onAdd={() => set('education', [...draft.education, { ...emptyEdu }])}>
            {draft.education.length === 0 && <Empty>No education yet.</Empty>}
            {draft.education.map((e, i) => (
              <ListItem key={i} onRemove={() => set('education', draft.education.filter((_, j) => j !== i))}>
                <div className="grid sm:grid-cols-2 gap-3">
                  <Input label="School" value={e.school} onChange={v => set('education', patchAt(draft.education, i, { school: v }))} max={160} />
                  <Input label="Degree" placeholder="BSc" value={e.degree} onChange={v => set('education', patchAt(draft.education, i, { degree: v }))} max={160} />
                  <Input label="Field" placeholder="Computer Science" value={e.field || ''} onChange={v => set('education', patchAt(draft.education, i, { field: v }))} max={160} />
                  <Input label="Year" placeholder="2020" value={e.year} onChange={v => set('education', patchAt(draft.education, i, { year: v }))} max={40} />
                </div>
              </ListItem>
            ))}
          </Section>

          <Section title="Certifications" hint="One per line">
            <textarea className="input min-h-[64px] text-xs" value={draft.certifications.join('\n')}
              onChange={e => set('certifications', e.target.value.split('\n').slice(0, 20))} />
          </Section>
        </div>

        {/* ── Live preview ── */}
        <div className="xl:sticky xl:top-20">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs text-zinc-500 uppercase tracking-wider">Live preview</span>
            <span className="text-[10px] text-zinc-600 font-mono">A4 · ATS-friendly</span>
          </div>
          <div className="rounded-xl overflow-auto max-h-[calc(100vh-7rem)] shadow-2xl shadow-black/40">
            <CVDocument cv={{ ...cleaned, email: user.email }} />
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── Import from pasted text (parsed off-thread) ──────────────────────────────

function ImportPanel({ onImport, draft, initialText = '' }: {
  onImport: (patch: Partial<CV>) => void; draft: CV; initialText?: string;
}) {
  const [text, setText] = useState(initialText);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  const run = () => {
    setBusy(true); setMsg('');
    const worker = new Worker(new URL('../workers/resumeParser.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<any>) => {
      worker.terminate();
      setBusy(false);
      if (!e.data?.success) { setMsg('Could not parse that text.'); return; }
      const d = e.data.data as { skills: string[]; phones: string[]; sections: Record<string, string> };
      const existing = new Set(draft.skills.map(s => s.toLowerCase()));
      const newSkills = d.skills.filter(s => !existing.has(s.toLowerCase()));
      const summaryKey = Object.keys(d.sections).find(k => k.startsWith('summary'));
      onImport({
        skills: [...draft.skills, ...newSkills].slice(0, 60),
        phone: draft.phone || d.phones[0] || '',
        summary: draft.summary || (summaryKey ? d.sections[summaryKey].slice(0, 2000) : ''),
      });
    };
    worker.onerror = () => { worker.terminate(); setBusy(false); setMsg('Parser failed.'); };
    worker.postMessage({ text });
  };

  return (
    <div className="glass rounded-xl p-5 mb-6">
      <p className="text-sm text-zinc-300 mb-1">Import from an existing CV</p>
      <p className="text-xs text-zinc-500 mb-3">
        {initialText ? 'This is the text of your uploaded CV.' : 'Paste the text of your current CV.'}
        {' '}We'll pull out skills, phone and summary — review before saving.
      </p>
      <textarea className="input min-h-[140px] font-mono text-xs" value={text} onChange={e => setText(e.target.value)} maxLength={30000} />
      <div className="flex items-center gap-3 mt-3">
        <button className="btn-primary text-sm" disabled={busy || text.trim().length < 20} onClick={run}>
          {busy ? 'Parsing…' : 'Extract'}
        </button>
        {msg && <span className="text-xs text-red-400">{msg}</span>}
      </div>
    </div>
  );
}

// ─── Small building blocks ────────────────────────────────────────────────────

function patchAt<T>(list: T[], i: number, patch: Partial<T>): T[] {
  return list.map((x, j) => (j === i ? { ...x, ...patch } : x));
}
function move<T>(list: T[], from: number, to: number): T[] {
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

function Section({ title, hint, onAdd, children }: { title: string; hint?: string; onAdd?: () => void; children: React.ReactNode }) {
  return (
    <section className="glass rounded-xl p-5">
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-xs text-zinc-400 uppercase tracking-wider">{title}</h2>
        <div className="flex items-center gap-3">
          {hint && <span className="text-[11px] text-zinc-600">{hint}</span>}
          {onAdd && <button className="text-xs text-accent hover:underline" onClick={onAdd}>+ Add</button>}
        </div>
      </div>
      <div className="space-y-3">{children}</div>
    </section>
  );
}

function ListItem({ children, onRemove, onUp }: { children: React.ReactNode; onRemove: () => void; onUp?: () => void }) {
  return (
    <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] p-4">
      <div className="flex justify-end gap-3 -mt-1 mb-2">
        {onUp && <button className="text-[11px] text-zinc-500 hover:text-zinc-200" onClick={onUp}>↑ Move up</button>}
        <button className="text-[11px] text-zinc-500 hover:text-red-400" onClick={onRemove}>Remove</button>
      </div>
      {children}
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="text-xs text-zinc-600">{children}</p>;
}

function Input({ label, value, onChange, placeholder, max, disabled, hint }: {
  label: string; value: string; onChange: (v: string) => void; placeholder?: string; max?: number; disabled?: boolean; hint?: string;
}) {
  return (
    <div>
      <label className="field-label">{label}{hint && <span className="text-zinc-600 normal-case tracking-normal"> · {hint}</span>}</label>
      <input className="input disabled:opacity-50" value={value} placeholder={placeholder} maxLength={max}
        disabled={disabled} onChange={e => onChange(e.target.value)} />
    </div>
  );
}

function TagInput({ values, onChange }: { values: string[]; onChange: (v: string[]) => void }) {
  const [input, setInput] = useState('');
  const add = (raw: string) => {
    const parts = raw.split(',').map(s => s.trim()).filter(Boolean);
    if (!parts.length) return;
    const seen = new Set(values.map(v => v.toLowerCase()));
    const next = [...values];
    for (const p of parts) if (!seen.has(p.toLowerCase()) && p.length <= 50) { next.push(p); seen.add(p.toLowerCase()); }
    onChange(next.slice(0, 60));
    setInput('');
  };
  return (
    <div>
      <div className="flex flex-wrap gap-1.5 mb-2">
        {values.map((s, i) => (
          <span key={s} className="tag flex items-center gap-1">
            {i > 0 && (
              <button className="text-zinc-600 hover:text-zinc-300" title="Move left"
                onClick={() => onChange(move(values, i, i - 1))}>‹</button>
            )}
            {s}
            <button className="text-zinc-600 hover:text-red-400" aria-label={`Remove ${s}`}
              onClick={() => onChange(values.filter(v => v !== s))}>×</button>
          </span>
        ))}
        {!values.length && <span className="text-xs text-zinc-600">Add your strongest skills first — they lead the CV.</span>}
      </div>
      <input className="input" placeholder="e.g. React, TypeScript, PostgreSQL" value={input}
        onChange={e => e.target.value.endsWith(',') ? add(e.target.value) : setInput(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Enter') { e.preventDefault(); add(input); }
          if (e.key === 'Backspace' && !input && values.length) onChange(values.slice(0, -1));
        }}
        onBlur={() => add(input)} />
    </div>
  );
}
