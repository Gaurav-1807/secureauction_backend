import type { Request, Response } from 'express';
import * as reputation from '../services/reputation.service';
export async function createReview(req: Request, res: Response) {
  res.status(201).json(await reputation.createReview(req.user!.uid, req.params.id!, req.body));
}
export async function publicProfile(req: Request, res: Response) {
  res.json(await reputation.publicProfile(req.params.id!));
}
