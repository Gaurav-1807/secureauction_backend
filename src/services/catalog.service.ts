import { createHash } from 'node:crypto';
import { db, withTransaction } from '../config/database';
import { ApiError } from '../common/problem';
import { publicId } from '../utils/ids';
import { env } from '../config/env';
import { sniffMime } from '../common/file-type';
import { storage } from './providers/storage';
import { writeAudit } from './audit.service';

const IMAGE_MIME: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
/** Public URL for a product image stored under the media/public root. */
export function productImageUrl(storageKey: string): string {
  return `${env.API_URL}/media/${storageKey}`;
}

/** Upload an image for a seller's own product. Returns the public URL. */
export async function addProductImage(sellerId: number, productPid: string, buffer: Buffer, _declaredMime: string) {
  const p = await db<{ id: number; public_id: string; seller_id: number; status: string }>('products').where({ public_id: productPid }).first();
  if (!p || p.seller_id !== sellerId) throw ApiError.notFound('Product not found');
  if (buffer.length > 8 * 1024 * 1024) throw ApiError.badRequest('FILE_TOO_LARGE', 'Image exceeds 8 MB');
  const sniffed = sniffMime(buffer);
  const ext = sniffed ? IMAGE_MIME[sniffed] : undefined;
  if (!sniffed || !ext) throw ApiError.badRequest('UPLOAD_REJECTED', 'Only JPG, PNG or WebP images are allowed');
  const count = Number((await db('product_images').where({ product_id: p.id }).count<{ c: number }[]>('* as c'))[0]?.c ?? 0);
  if (count >= 8) throw ApiError.badRequest('TOO_MANY_IMAGES', 'A listing can have at most 8 images');
  const fileId = publicId();
  const rel = `products/${p.id}/${fileId}.${ext}`;
  await storage.put(`public/${rel}`, buffer);
  const sha256 = createHash('sha256').update(buffer).digest('hex');
  await db('files').insert({ storage_key: `public/${rel}`, owner_id: sellerId, purpose: 'product', mime: sniffed, size: buffer.length, sha256, scan_status: 'CLEAN', is_public: true });
  await db('product_images').insert({ product_id: p.id, storage_key: rel, sha256, is_primary: count === 0, sort_order: count });
  await writeAudit({ actorUserId: sellerId, action: 'product.image_added', entityType: 'product', entityId: p.id });
  return { url: productImageUrl(rel), isPrimary: count === 0 };
}

export async function listCategories() {
  return db('categories').where({ status: 'ACTIVE' }).select('id', 'parent_id', 'slug', 'name', 'description').orderBy('sort_order');
}

async function ownedProduct(sellerId: number, productPid: string) {
  const p = await db<{ id: number; public_id: string; seller_id: number; status: string; current_version_id: number | null }>('products')
    .where({ public_id: productPid })
    .first();
  if (!p || p.seller_id !== sellerId) throw ApiError.notFound('Product not found');
  return p;
}

export async function createProduct(sellerId: number, input: {
  categoryId?: string; title: string; description: string; condition: string;
  estimatedValueMinor: number; currency: string; attributes?: Record<string, unknown>;
}) {
  let categoryId: number | null = null;
  if (input.categoryId) {
    const cat = await db<{ id: number; slug: string }>('categories').where({ slug: input.categoryId }).orWhere({ id: Number(input.categoryId) || 0 }).first();
    categoryId = cat?.id ?? null;
  }
  const pid = publicId();
  await withTransaction(async (trx) => {
    const productId = await trx('products').insert({ public_id: pid, seller_id: sellerId, category_id: categoryId, status: 'DRAFT' }).then((r) => r[0] as number);
    const versionId = await trx('listing_versions').insert({
      product_id: productId, version_no: 1, title: input.title, description: input.description, condition: input.condition,
      estimated_value_minor: input.estimatedValueMinor, currency: input.currency,
      attributes: input.attributes ? JSON.stringify(input.attributes) : null, review_status: 'DRAFT',
    }).then((r) => r[0] as number);
    await trx('products').where({ id: productId }).update({ current_version_id: versionId });
    await writeAudit({ actorUserId: sellerId, action: 'product.created', entityType: 'product', entityId: productId }, trx);
  });
  return { id: pid, status: 'DRAFT' };
}

export async function updateProduct(sellerId: number, productPid: string, input: Record<string, unknown>) {
  const p = await ownedProduct(sellerId, productPid);
  if (!['DRAFT', 'REJECTED', 'APPROVED'].includes(p.status)) throw ApiError.badRequest('NOT_EDITABLE', 'Product cannot be edited now');
  await withTransaction(async (trx) => {
    const current = await trx('listing_versions').where({ id: p.current_version_id }).first();
    const maxVer = (await trx('listing_versions').where({ product_id: p.id }).max<{ m: number }[]>('version_no as m'))[0]?.m ?? 0;
    const versionId = await trx('listing_versions').insert({
      product_id: p.id, version_no: maxVer + 1,
      title: (input.title as string) ?? current.title,
      description: (input.description as string) ?? current.description,
      condition: (input.condition as string) ?? current.condition,
      estimated_value_minor: (input.estimatedValueMinor as number) ?? current.estimated_value_minor,
      currency: (input.currency as string) ?? current.currency,
      attributes: input.attributes ? JSON.stringify(input.attributes) : current.attributes,
      review_status: 'DRAFT',
    }).then((r) => r[0] as number);
    await trx('products').where({ id: p.id }).update({ current_version_id: versionId, status: 'DRAFT' });
    await writeAudit({ actorUserId: sellerId, action: 'product.updated', entityType: 'product', entityId: p.id, newValue: { version: maxVer + 1 } }, trx);
  });
  return { id: productPid, status: 'DRAFT' };
}

export async function submitProduct(sellerId: number, productPid: string) {
  const p = await ownedProduct(sellerId, productPid);
  if (!['DRAFT', 'REJECTED'].includes(p.status)) throw ApiError.badRequest('NOT_SUBMITTABLE', 'Product cannot be submitted');
  await withTransaction(async (trx) => {
    await trx('listing_versions').where({ id: p.current_version_id }).update({ review_status: 'SUBMITTED', submitted_at: new Date() });
    await trx('products').where({ id: p.id }).update({ status: 'PENDING_REVIEW' });
    await writeAudit({ actorUserId: sellerId, action: 'product.submitted', entityType: 'product', entityId: p.id }, trx);
  });
  return { status: 'PENDING_REVIEW' };
}

export async function adminListListings(status = 'PENDING_REVIEW') {
  return db('products as p')
    .join('users as u', 'u.id', 'p.seller_id')
    .join('listing_versions as lv', 'lv.id', 'p.current_version_id')
    .where('p.status', status)
    .select('p.public_id as id', 'lv.title', 'lv.estimated_value_minor as estimatedValueMinor', 'u.email as seller', 'lv.submitted_at')
    .orderBy('lv.submitted_at', 'desc')
    .limit(100);
}

export async function adminReviewListing(reviewerId: number, productPid: string, decision: 'APPROVED' | 'REJECTED', reason: string) {
  const p = await db<{ id: number; public_id: string; status: string; current_version_id: number | null }>('products').where({ public_id: productPid }).first();
  if (!p) throw ApiError.notFound('Product not found');
  if (p.status !== 'PENDING_REVIEW') throw ApiError.badRequest('NOT_REVIEWABLE', 'Product is not awaiting review');
  await withTransaction(async (trx) => {
    await trx('listing_versions').where({ id: p.current_version_id }).update({ review_status: decision, reviewed_by: reviewerId, reviewed_at: new Date(), review_notes: reason });
    await trx('products').where({ id: p.id }).update({
      status: decision === 'APPROVED' ? 'APPROVED' : 'REJECTED',
      approved_version_id: decision === 'APPROVED' ? p.current_version_id : null,
    });
    await writeAudit({ actorUserId: reviewerId, permission: 'listing:review', action: `listing.${decision.toLowerCase()}`, entityType: 'product', entityId: p.id, reason }, trx);
  });
  return { status: decision };
}

export async function getPublicProduct(productPid: string) {
  const p = await db<{ id: number; public_id: string; approved_version_id: number | null; seller_id: number; status: string }>('products').where({ public_id: productPid, status: 'APPROVED' }).first();
  if (!p || !p.approved_version_id) throw ApiError.notFound('Product not found');
  const version = await db('listing_versions').where({ id: p.approved_version_id }).first();
  const imgs = await db('product_images').where({ product_id: p.id }).orderBy('sort_order').select('storage_key', 'is_primary');
  const images = imgs.map((i) => ({ url: productImageUrl(i.storage_key), isPrimary: Boolean(i.is_primary) }));
  return { id: productPid, listing: version, images };
}

/** Primary image URLs for a set of product ids (for auction cards/detail). */
export async function primaryImageUrls(productIds: number[]): Promise<Map<number, string>> {
  if (productIds.length === 0) return new Map();
  const rows = await db('product_images').whereIn('product_id', productIds).where({ is_primary: true }).select('product_id', 'storage_key');
  return new Map(rows.map((r: { product_id: number; storage_key: string }) => [r.product_id, productImageUrl(r.storage_key)]));
}

/** A seller's own listings (products) with the latest version title + status. */
export async function listMyProducts(sellerId: number) {
  return db('products as p')
    .where({ 'p.seller_id': sellerId })
    .leftJoin('listing_versions as lv', 'lv.id', 'p.current_version_id')
    .orderBy('p.id', 'desc')
    .limit(100)
    .select('p.public_id as id', 'p.status', 'lv.title', 'lv.condition', 'lv.estimated_value_minor as estimatedValueMinor', 'p.created_at as createdAt');
}
