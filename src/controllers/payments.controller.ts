import type { Request, Response } from 'express';
import * as payments from '../services/payments.service';

export async function webhook(req: Request, res: Response) {
  const signature = req.header('x-webhook-signature') ?? req.header('x-razorpay-signature') ?? '';
  const raw = req.rawBody ?? JSON.stringify(req.body ?? {});
  const r = await payments.handleWebhook(req.params.provider!, raw, signature);
  res.json(r);
}
