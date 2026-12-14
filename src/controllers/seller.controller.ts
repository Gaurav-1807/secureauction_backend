import type { Request, Response } from 'express';
import * as seller from '../services/seller.service';
import { ApiError } from '../common/problem';

// ---- Seller onboarding (self-service) ----
export async function getOnboarding(req: Request, res: Response) {
  res.json(await seller.getMyProfile(req.user!.uid));
}
export async function saveOnboarding(req: Request, res: Response) {
  res.status(201).json(await seller.saveBusinessDetails(req.user!.uid, req.body));
}
export async function uploadOnboardingDocument(req: Request, res: Response) {
  if (!req.file) throw ApiError.badRequest('NO_FILE', 'A file is required (field name: file)');
  res.status(201).json(await seller.addDocument({
    userId: req.user!.uid,
    docType: req.body.docType,
    buffer: req.file.buffer,
    declaredMime: req.file.mimetype,
  }));
}
export async function submitOnboarding(req: Request, res: Response) {
  res.json(await seller.submit(req.user!.uid));
}

// ---- Admin review ----
export async function adminListApplications(req: Request, res: Response) {
  res.json(await seller.adminList(typeof req.query.status === 'string' ? req.query.status : undefined));
}
export async function adminGetApplication(req: Request, res: Response) {
  res.json(await seller.adminGet(req.params.id!));
}
export async function adminReviewApplication(req: Request, res: Response) {
  res.json(await seller.adminReview(req.user!.uid, req.params.id!, req.body.decision, req.body.reason));
}
