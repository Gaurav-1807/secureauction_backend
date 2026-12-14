import type { Request, Response } from 'express';
import * as catalog from '../services/catalog.service';

export async function listCategories(_req: Request, res: Response) {
  res.json({ categories: await catalog.listCategories() });
}
export async function getProduct(req: Request, res: Response) {
  res.json(await catalog.getPublicProduct(req.params.id!));
}
export async function createProduct(req: Request, res: Response) {
  res.status(201).json(await catalog.createProduct(req.user!.uid, req.body));
}
export async function updateProduct(req: Request, res: Response) {
  res.json(await catalog.updateProduct(req.user!.uid, req.params.id!, req.body));
}
export async function submitProduct(req: Request, res: Response) {
  res.json(await catalog.submitProduct(req.user!.uid, req.params.id!));
}
export async function myProducts(req: Request, res: Response) {
  res.json({ products: await catalog.listMyProducts(req.user!.uid) });
}
export async function uploadImage(req: Request, res: Response) {
  const f = (req as unknown as { file?: { buffer: Buffer; mimetype: string } }).file;
  if (!f) { res.status(400).json({ code: 'NO_FILE', detail: 'An image file is required (field name: file)' }); return; }
  res.status(201).json(await catalog.addProductImage(req.user!.uid, req.params.id!, f.buffer, f.mimetype));
}
