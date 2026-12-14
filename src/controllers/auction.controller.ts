import type { Request, Response } from 'express';
import * as auctions from '../services/auction.service';

export async function list(req: Request, res: Response) {
  res.json(await auctions.listAuctions({
    status: req.query.status as string,
    cursor: req.query.cursor as string,
    limit: Number(req.query.limit) || undefined,
    category: (req.query.category as string) || undefined,
    q: (req.query.q as string) || undefined,
  }));
}
export async function detail(req: Request, res: Response) {
  res.json(await auctions.getPublicAuction(req.params.id!, req.user?.uid));
}
export async function bids(req: Request, res: Response) {
  res.json(await auctions.listAuctionBids(req.params.id!, req.user?.uid));
}
export async function search(req: Request, res: Response) {
  res.json(await auctions.searchAuctions((req.query.q as string) ?? ''));
}
export async function create(req: Request, res: Response) {
  res.status(201).json(await auctions.createAuction(req.user!.uid, req.body));
}
export async function submit(req: Request, res: Response) {
  res.json(await auctions.submitAuction(req.user!.uid, req.params.id!));
}
export async function cancel(req: Request, res: Response) {
  res.json(await auctions.cancelAuction(req.user!.uid, req.params.id!));
}
export async function watch(req: Request, res: Response) {
  res.json(await auctions.addWatch(req.user!.uid, req.params.id!));
}
export async function unwatch(req: Request, res: Response) {
  res.json(await auctions.removeWatch(req.user!.uid, req.params.id!));
}
export async function myWatchlist(req: Request, res: Response) {
  res.json({ items: await auctions.listWatch(req.user!.uid) });
}
export async function myAuctions(req: Request, res: Response) {
  res.json({ auctions: await auctions.listMyAuctions(req.user!.uid) });
}
