import { Router, type Request } from 'express';
import multer from 'multer';
import path from 'node:path';
import crypto from 'node:crypto';
import { and, count, eq } from 'drizzle-orm';
import { db } from '../../db/client';
import { documents } from '../../db/schema';
import { env } from '../../config/env';
import { asyncHandler, ok, uuidParam } from '../../lib/http';
import { AppError, badRequest, conflict, forbidden, notFound, unprocessable } from '../../lib/errors';
import { sha256 } from '../../lib/crypto';
import { audit } from '../../lib/audit';
import { authorize } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import { storage } from '../../integrations/storage';
import { enqueueScan } from '../../integrations/documentQueue';
import { loadClaimForUser } from '../claims/routes';

export const claimDocumentsRouter = Router({ mergeParams: true });
export const documentsRouter = Router();

const ALLOWED: Record<string, { ext: string[]; magic: (b: Buffer) => boolean }> = {
  'application/pdf': { ext: ['.pdf'], magic: (b) => b.subarray(0, 4).toString('latin1') === '%PDF' },
  'image/png': { ext: ['.png'], magic: (b) => b.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])) },
  'image/jpeg': { ext: ['.jpg', '.jpeg'], magic: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
};
const MAX_DOCS_PER_CLAIM = 10;
const DOC_ROLES = ['POLICYHOLDER', 'AGENT', 'CLAIMS_OFFICER', 'ADMIN'] as const;

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: env.MAX_UPLOAD_MB * 1024 * 1024, files: 1 } });

/** Upload evidence: type allow-list + extension + magic-byte sniffing + size limit + per-claim cap. */
claimDocumentsRouter.post('/', authorize('POLICYHOLDER', 'AGENT', 'CLAIMS_OFFICER'), validate(uuidParam, 'params'), upload.single('file'), asyncHandler(async (req, res) => {
  const r = await loadClaimForUser(req.params.id, req.user!);
  if (['SETTLED', 'SETTLEMENT_PENDING'].includes(r.claim.status)) throw unprocessable('CLAIM_CLOSED', 'Documents cannot be added to a claim in settlement');
  const f = req.file;
  if (!f) throw badRequest('A file field named "file" is required');
  const rule = ALLOWED[f.mimetype];
  const ext = path.extname(f.originalname).toLowerCase();
  if (!rule || !rule.ext.includes(ext)) throw new AppError(415, 'UNSUPPORTED_FILE_TYPE', 'Only PDF, PNG and JPEG files are accepted');
  if (!rule.magic(f.buffer)) throw new AppError(415, 'FILE_CONTENT_MISMATCH', 'File content does not match its declared type');
  const [{ n }] = await db.select({ n: count() }).from(documents).where(eq(documents.claimId, r.claim.id));
  if (n >= MAX_DOCS_PER_CLAIM) throw conflict('TOO_MANY_DOCUMENTS', `A claim can hold at most ${MAX_DOCS_PER_CLAIM} documents`);
  const safeName = path.basename(f.originalname).replace(/[^\w.\- ]/g, '_').slice(0, 120);
  const key = `claims/${r.claim.id}/${crypto.randomUUID()}${ext}`;
  await storage.putObject(key, f.buffer, f.mimetype);
  const [doc] = await db.transaction(async (tx) => {
    const d = await tx.insert(documents).values({ claimId: r.claim.id, uploadedById: req.user!.id, fileName: safeName, mimeType: f.mimetype, sizeBytes: f.size, storageKey: key, sha256: sha256(f.buffer) }).returning();
    await audit(req, { action: 'DOCUMENT_UPLOADED', entityType: 'Claim', entityId: r.claim.id, metadata: { documentId: d[0].id, fileName: safeName, size: f.size } }, tx);
    return d;
  }).catch(async (e) => { await storage.deleteObject(key); throw e; });
  await enqueueScan(doc.id);
  ok(res, { ...doc, storageKey: undefined }, 201);
}));

async function loadDoc(id: string, user: NonNullable<Express.Request['user']>, action: string, req: Request) {
  const [doc] = await db.select().from(documents).where(eq(documents.id, id)).limit(1);
  if (!doc) throw notFound('Document');
  if (!(DOC_ROLES as readonly string[]).includes(user.role)) {
    await audit(req, { action: 'DOCUMENT_ACCESS_DENIED', entityType: 'Document', entityId: id, metadata: { attempted: action } });
    throw forbidden('You are not permitted to access claim documents');
  }
  try { await loadClaimForUser(doc.claimId, user); }
  catch (e) { await audit(req, { action: 'DOCUMENT_ACCESS_DENIED', entityType: 'Document', entityId: id, metadata: { attempted: action } }); throw e; }
  return doc;
}

/** Authorised, audited download. Integrity is re-verified on every read. Rejected (malware) files are never served. */
documentsRouter.get('/:id/download', validate(uuidParam, 'params'), asyncHandler(async (req, res) => {
  const doc = await loadDoc(req.params.id, req.user!, 'download', req);
  if (doc.scanStatus === 'REJECTED') throw unprocessable('DOCUMENT_QUARANTINED', 'This document failed security scanning and is quarantined');
  const body = await storage.getObject(doc.storageKey).catch(() => { throw notFound('Stored object'); });
  if (sha256(body) !== doc.sha256) throw unprocessable('INTEGRITY_FAILURE', 'Stored document failed integrity verification');
  await audit(req, { action: 'DOCUMENT_DOWNLOADED', entityType: 'Document', entityId: doc.id, metadata: { claimId: doc.claimId } });
  res.setHeader('Content-Type', doc.mimeType);
  res.setHeader('Content-Disposition', `attachment; filename="${doc.fileName.replace(/"/g, '')}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(body);
}));

/** Uploader may withdraw their own document while the claim is still SUBMITTED. */
documentsRouter.delete('/:id', validate(uuidParam, 'params'), asyncHandler(async (req, res) => {
  const doc = await loadDoc(req.params.id, req.user!, 'delete', req);
  if (doc.uploadedById !== req.user!.id && req.user!.role !== 'ADMIN') throw forbidden('Only the uploader can remove this document');
  const r = await loadClaimForUser(doc.claimId, req.user!);
  if (r.claim.status !== 'SUBMITTED') throw unprocessable('CLAIM_LOCKED', 'Documents can only be removed before review starts');
  await db.transaction(async (tx) => {
    await tx.delete(documents).where(and(eq(documents.id, doc.id)));
    await audit(req, { action: 'DOCUMENT_DELETED', entityType: 'Document', entityId: doc.id, metadata: { claimId: doc.claimId } }, tx);
  });
  await storage.deleteObject(doc.storageKey);
  ok(res, { deleted: true });
}));
