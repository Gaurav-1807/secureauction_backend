import type { Request, Response } from 'express';
import * as v from '../services/verification.service';
import { ApiError } from '../common/problem';

export async function createRequest(req: Request, res: Response) {
  res.status(201).json(await v.createRequest(req.user!.uid, req.body.type));
}
export async function uploadDocument(req: Request, res: Response) {
  if (!req.file) throw ApiError.badRequest('NO_FILE', 'A file is required (field name: file)');
  const r = await v.addDocument({
    userId: req.user!.uid,
    requestPid: req.params.id!,
    docType: req.body.docType ?? 'DOCUMENT',
    buffer: req.file.buffer,
    declaredMime: req.file.mimetype,
    numberPlain: req.body.number,
  });
  res.status(201).json(r);
}
export async function submit(req: Request, res: Response) {
  res.json(await v.submit(req.user!.uid, req.params.id!));
}
export async function myVerification(req: Request, res: Response) {
  res.json(await v.myStatus(req.user!.uid));
}
