import type { Request, Response } from 'express';
import * as orders from '../services/order.service';

export async function list(req: Request, res: Response) {
  res.json({ orders: await orders.listMyOrders(req.user!.uid) });
}
export async function detail(req: Request, res: Response) {
  res.json(await orders.getOrder(req.params.id!, req.user!.uid));
}
export async function pay(req: Request, res: Response) {
  res.status(201).json(await orders.payOrder(req.params.id!, req.user!.uid));
}

import * as fulfilment from '../services/fulfilment.service';

export async function ship(req: Request, res: Response) {
  res.status(201).json(await fulfilment.addShipment(req.user!.uid, req.params.id!, req.body));
}
export async function confirmDelivery(req: Request, res: Response) {
  res.json(await fulfilment.confirmDelivery(req.user!.uid, req.params.id!));
}
export async function accept(req: Request, res: Response) {
  res.json(await fulfilment.acceptItem(req.user!.uid, req.params.id!));
}
export async function declareDefault(req: Request, res: Response) {
  res.json(await fulfilment.declareDefault(req.user!.uid, req.params.id!, req.body.reason));
}
export async function sellerOrders(req: Request, res: Response) {
  res.json({ orders: await orders.listSellerOrders(req.user!.uid) });
}
