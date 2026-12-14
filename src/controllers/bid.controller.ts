import type { Request, Response } from 'express';
import * as bidding from '../services/bidding.service';
import { buyNow as buyNowService } from '../services/order.service';

export async function placeBid(req: Request, res: Response) {
  const r = await bidding.placeBid(req.params.id!, req.user!.uid, req.body.amountMinor, req.body.maxAmountMinor, {
    ip: req.ip, userAgent: req.header('user-agent'), idempotencyKey: req.header('idempotency-key'),
  });
  res.status(201).json(r);
}
export async function deposit(req: Request, res: Response) {
  res.status(201).json(await bidding.placeDeposit(req.params.id!, req.user!.uid));
}
export async function eligibility(req: Request, res: Response) {
  res.json(await bidding.getEligibility(req.params.id!, req.user!.uid));
}
export async function buyNow(req: Request, res: Response) {
  res.status(201).json(await buyNowService(req.params.id!, req.user!.uid));
}
