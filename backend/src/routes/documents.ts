/**
 * documents.ts — upload, read and remove the signed-in user's own CV and cover letter.
 *
 *   GET    /api/user/documents               list uploaded documents
 *   PUT    /api/user/documents/:kind         upload/replace (raw file body, X-Filename header)
 *   GET    /api/user/documents/:kind/text    extracted text
 *   GET    /api/user/documents/:kind/file    download the original file
 *   DELETE /api/user/documents/:kind         remove it
 *
 * :kind is "cv" or "cover_letter". Files stay on this server.
 */
import express, { Router, Response, NextFunction } from 'express';
import { requireAuth, asyncHandler, AuthRequest } from '../middleware/auth';
import {
  DOC_KINDS, DocKind, MAX_UPLOAD_BYTES, DocumentError,
  listDocuments, saveDocument, getDocumentFile, deleteDocument,
} from '../services/documents';

const router = Router();
router.use(requireAuth);

function kindParam(req: AuthRequest, res: Response, next: NextFunction) {
  if (!DOC_KINDS.includes(req.params.kind as DocKind)) {
    res.status(404).json({ error: 'Unknown document type — use cv or cover_letter' });
    return;
  }
  next();
}

const handle = (e: unknown, res: Response) => {
  if (e instanceof DocumentError) return res.status(e.status).json({ error: e.message });
  throw e;
};

router.get('/', asyncHandler(async (req: AuthRequest, res: Response) => {
  res.json(await listDocuments(req.userId!));
}));

router.put('/:kind', kindParam,
  express.raw({ type: () => true, limit: MAX_UPLOAD_BYTES }),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    let filename = String(req.get('x-filename') || 'document');
    try { filename = decodeURIComponent(filename); } catch { /* keep as sent */ }
    try {
      const doc = await saveDocument(req.userId!, req.params.kind as DocKind, filename, body);
      return res.status(201).json(doc);
    } catch (e) { return handle(e, res); }
  }));

router.get('/:kind/text', kindParam, asyncHandler(async (req: AuthRequest, res: Response) => {
  const f = await getDocumentFile(req.userId!, req.params.kind as DocKind);
  if (!f) return res.status(404).json({ error: 'Nothing uploaded yet' });
  return res.json({ text: f.text });
}));

router.get('/:kind/file', kindParam, asyncHandler(async (req: AuthRequest, res: Response) => {
  const f = await getDocumentFile(req.userId!, req.params.kind as DocKind);
  if (!f) return res.status(404).json({ error: 'Nothing uploaded yet' });
  res.setHeader('Content-Type', f.mime);
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(f.filename)}`);
  res.setHeader('Cache-Control', 'private, no-store');
  return res.sendFile(f.path);
}));

router.delete('/:kind', kindParam, asyncHandler(async (req: AuthRequest, res: Response) => {
  const ok = await deleteDocument(req.userId!, req.params.kind as DocKind);
  res.status(ok ? 200 : 404).json(ok ? { ok: true } : { error: 'Nothing uploaded yet' });
}));

export default router;
