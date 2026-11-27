/**
 * documents.ts — a user's own CV and cover letter, uploaded through the web app.
 *
 * The original file is kept on the server's disk (UPLOAD_DIR, default data/uploads/<userId>/,
 * which is the Docker data volume) and its text is extracted once and stored in
 * user_documents. When an application is prepared, the AI reads that text: the CV as extra
 * facts about the candidate, the cover letter as the candidate's own voice.
 */
import { randomUUID } from 'crypto';
import { mkdirSync, writeFileSync, renameSync, unlinkSync, existsSync } from 'fs';
import { dirname, join, resolve } from 'path';
import { dbAll, dbGet, dbRun } from '../db/database';
import { config } from '../config';

export const DOC_KINDS = ['cv', 'cover_letter'] as const;
export type DocKind = typeof DOC_KINDS[number];
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const MAX_TEXT_CHARS = 30_000;

const UPLOAD_DIR = resolve(process.env.UPLOAD_DIR
  || join(config.databaseUrl.startsWith('postgres') ? './data' : dirname(config.databaseUrl), 'uploads'));

const TYPES: Record<string, { mime: string; ext: string }> = {
  pdf: { mime: 'application/pdf', ext: 'pdf' },
  docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', ext: 'docx' },
  txt: { mime: 'text/plain; charset=utf-8', ext: 'txt' },
  md: { mime: 'text/markdown; charset=utf-8', ext: 'md' },
};

export class DocumentError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/** Identify the file by its bytes, not its name: PDF, DOCX (zip with word/), or UTF-8 text. */
function detectType(buf: Buffer, filename: string): keyof typeof TYPES {
  const ext = filename.toLowerCase().split('.').pop() || '';
  if (buf.subarray(0, 5).toString('latin1') === '%PDF-') return 'pdf';
  if (buf[0] === 0x50 && buf[1] === 0x4b) {
    if (ext === 'docx' || buf.includes(Buffer.from('word/'))) return 'docx';
    throw new DocumentError(415, 'Only .docx Word files are supported (not other zip-based formats)');
  }
  if (ext === 'doc') throw new DocumentError(415, 'Old .doc files are not supported — save it as .docx or PDF');
  if (ext === 'pdf' || ext === 'docx') {
    throw new DocumentError(415, `That file is named .${ext} but isn't a real ${ext === 'pdf' ? 'PDF' : 'Word'} file`);
  }
  const text = buf.toString('utf8');
  // Text files: valid UTF-8 and no NUL bytes
  if (!buf.includes(0) && Buffer.from(text, 'utf8').equals(buf)) return ext === 'md' ? 'md' : 'txt';
  throw new DocumentError(415, 'Upload a PDF, Word (.docx), or plain-text file');
}

async function extractText(buf: Buffer, type: keyof typeof TYPES): Promise<string> {
  let text = '';
  try {
    if (type === 'pdf') {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const pdfParse = require('pdf-parse/lib/pdf-parse.js');
      text = (await pdfParse(buf, { max: 20 })).text;
    } else if (type === 'docx') {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const mammoth = require('mammoth');
      text = (await mammoth.extractRawText({ buffer: buf })).value;
    } else {
      text = buf.toString('utf8');
    }
  } catch {
    throw new DocumentError(422, 'Could not read that file — is it password-protected or damaged?');
  }
  return text.replace(/\r/g, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, MAX_TEXT_CHARS);
}

const userDir = (userId: string) => {
  if (!/^[A-Za-z0-9-]{1,64}$/.test(userId)) throw new DocumentError(400, 'Bad user id');
  return join(UPLOAD_DIR, userId);
};

const toMeta = (r: any) => ({
  kind: r.kind as DocKind, filename: r.filename, mime: r.mime, size: Number(r.size),
  uploadedAt: r.uploaded_at, textLength: (r.text || '').length,
});

export async function listDocuments(userId: string) {
  return (await dbAll('SELECT * FROM user_documents WHERE user_id = ? ORDER BY kind', [userId])).map(toMeta);
}

/** Store (or replace) one document. Returns its metadata and the extracted text. */
export async function saveDocument(userId: string, kind: DocKind, filename: string, buf: Buffer) {
  if (!buf.length) throw new DocumentError(400, 'The file is empty');
  if (buf.length > MAX_UPLOAD_BYTES) throw new DocumentError(413, 'Files can be at most 5 MB');
  const safeName = (filename || 'document').replace(/[\\/\0\r\n"]/g, '_').slice(0, 200);
  const type = detectType(buf, safeName);
  const text = await extractText(buf, type);
  if (text.length < 50) {
    throw new DocumentError(422, type === 'pdf'
      ? 'No text found in that PDF — if it is a scanned image, export it with text (or upload .docx)'
      : 'That file has almost no text in it');
  }

  const dir = userDir(userId);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const storedName = `${kind}-${randomUUID()}.${TYPES[type].ext}`;
  const tmp = join(dir, `.${storedName}.tmp`);
  writeFileSync(tmp, buf, { mode: 0o600 });
  renameSync(tmp, join(dir, storedName));

  const old = await dbGet('SELECT stored_name FROM user_documents WHERE user_id = ? AND kind = ?', [userId, kind]);
  const now = new Date().toISOString();
  if (old) {
    await dbRun(`UPDATE user_documents SET filename = ?, mime = ?, size = ?, stored_name = ?, text = ?, uploaded_at = ?
                 WHERE user_id = ? AND kind = ?`, [safeName, TYPES[type].mime, buf.length, storedName, text, now, userId, kind]);
    removeFile(dir, old.stored_name);
  } else {
    await dbRun(`INSERT INTO user_documents (id, user_id, kind, filename, mime, size, stored_name, text, uploaded_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, [randomUUID(), userId, kind, safeName, TYPES[type].mime, buf.length, storedName, text, now]);
  }
  return { ...toMeta({ kind, filename: safeName, mime: TYPES[type].mime, size: buf.length, uploaded_at: now, text }), text };
}

export async function getDocumentFile(userId: string, kind: DocKind) {
  const row = await dbGet('SELECT * FROM user_documents WHERE user_id = ? AND kind = ?', [userId, kind]);
  if (!row) return null;
  const path = join(userDir(userId), row.stored_name);
  return existsSync(path) ? { path, filename: row.filename as string, mime: row.mime as string, text: row.text as string } : null;
}

export async function deleteDocument(userId: string, kind: DocKind): Promise<boolean> {
  const row = await dbGet('SELECT stored_name FROM user_documents WHERE user_id = ? AND kind = ?', [userId, kind]);
  if (!row) return false;
  await dbRun('DELETE FROM user_documents WHERE user_id = ? AND kind = ?', [userId, kind]);
  removeFile(userDir(userId), row.stored_name);
  return true;
}

function removeFile(dir: string, name: string) {
  try { unlinkSync(join(dir, name)); } catch { /* already gone */ }
}

/** The text the AI should use when preparing this user's applications. */
export async function documentTexts(userId: string): Promise<{ cv?: string; coverLetter?: string }> {
  const rows = await dbAll('SELECT kind, text FROM user_documents WHERE user_id = ?', [userId]);
  const by = Object.fromEntries(rows.map((r: any) => [r.kind, r.text as string]));
  return { cv: by.cv || undefined, coverLetter: by.cover_letter || undefined };
}
