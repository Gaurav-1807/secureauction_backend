import type { Request, Response } from 'express';
import * as wallet from '../services/wallet.service';

export async function getWallet(req: Request, res: Response) {
  res.json(await wallet.balances(req.user!.uid));
}
export async function topup(req: Request, res: Response) {
  res.status(201).json(await wallet.topUp(req.user!.uid, req.body.amountMinor));
}
export async function topupVerify(req: Request, res: Response) {
  res.json(await wallet.verifyTopUp(req.user!.uid, {
    orderId: req.body.razorpay_order_id,
    paymentId: req.body.razorpay_payment_id,
    signature: req.body.razorpay_signature,
  }));
}
export async function withdraw(req: Request, res: Response) {
  res.status(201).json(await wallet.withdraw(req.user!.uid, req.body.amountMinor));
}
