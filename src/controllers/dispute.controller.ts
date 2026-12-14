import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';
import * as disputes from '../services/dispute.service';
import { sniffMime, ALLOWED_DOC_MIME, MAX_DOC_BYTES } from '../common/file-type';
import { storage } from '../services/providers/storage';
import { publicId } from '../utils/ids';
import { ApiError } from '../common/problem';

export async function open(req: Request, res: Response) {
  res.status(201).json(await disputes.openDispute(req.user!.uid, req.params.id!, req.body));
}
export async function detail(req: Request, res: Response) {
  const isAdmin = (req.user!.perms ?? []).includes('dispute:resolve');
  res.json(await disputes.getDispute(req.params.id!, req.user!.uid, isAdmin));
}
export async function message(req: Request, res: Response) {
  const internal = Boolean(req.body.internal) && (req.user!.perms ?? []).includes('dispute:resolve');
  res.status(201).json(await disputes.addMessage(req.user!.uid, req.params.id!, req.body.body, internal));
}
export async function respond(req: Request, res: Response) {
  res.json(await disputes.sellerRespond(req.user!.uid, req.params.id!, req.body.body));
}
export async function appeal(req: Request, res: Response) {
  res.json(await disputes.appeal(req.user!.uid, req.params.id!));
}
export async function evidence(req: Request, res: Response) {
  if (!req.file) throw ApiError.badRequest('NO_FILE', 'A file is required (field name: file)');
  if (req.file.size > MAX_DOC_BYTES) throw ApiError.badRequest('FILE_TOO_LARGE', 'Evidence exceeds 20 MB');
  const mime = sniffMime(req.file.buffer);
  if (!mime || !ALLOWED_DOC_MIME.has(mime)) throw ApiError.badRequest('UPLOAD_REJECTED', 'Unsupported file type');
  const key = `dispute/${req.params.id}/${publicId()}`;
  await storage.put(key, req.file.buffer);
  const sha256 = createHash('sha256').update(req.file.buffer).digest('hex');
  res.status(201).json(await disputes.addEvidence(req.user!.uid, req.params.id!, { storageKey: key, mime, size: req.file.size, sha256, description: req.body.description }));
}
