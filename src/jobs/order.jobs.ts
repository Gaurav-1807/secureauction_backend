import { db } from '../config/database';
import { logger } from '../config/logger';
import { releaseToSeller } from '../services/order.service';
import { onBuyerDefault } from '../services/risk.service';

const AUCTIONS_QUEUE = 'auctions';

export async function scheduleOrderDeadline(orderId: number, type: 'payment' | 'inspection', when: Date): Promise<void> {
  const { getQueue } = await import('../config/bullmq');
  await getQueue(AUCTIONS_QUEUE).add(`order.${type}-deadline`, { orderId }, { delay: Math.max(0, when.getTime() - Date.now()), jobId: `order-${orderId}-${type}` });
}

/** Payment deadline: unpaid order → DEFAULT_REVIEW. Idempotent. */
export async function onPaymentDeadline(orderId: number): Promise<void> {
  const o = await db('orders').where({ id: orderId }).first();
  if (!o || o.status !== 'AWAITING_PAYMENT') return;
  await db('orders').where({ id: orderId }).update({ status: 'DEFAULT_REVIEW', version: o.version + 1 });
  await db('order_events').insert({ order_id: orderId, type: 'default_review', from_status: 'AWAITING_PAYMENT', to_status: 'DEFAULT_REVIEW', payload: JSON.stringify({ reason: 'payment deadline passed' }) });
  await db('default_reviews').insert({ order_id: orderId, buyer_id: o.buyer_id, claimed_reason: 'payment deadline passed', status: 'OPEN' });
  await onBuyerDefault(o.buyer_id, orderId);
  logger.info('[order] payment deadline -> DEFAULT_REVIEW', { orderId });
}

/** Inspection deadline: no dispute → auto-release escrow to the seller. Idempotent. */
export async function onInspectionDeadline(orderId: number): Promise<void> {
  const o = await db('orders').where({ id: orderId }).first();
  if (!o || o.status !== 'INSPECTION') return;
  await releaseToSeller(o.public_id);
  logger.info('[order] inspection deadline -> auto-released', { orderId });
}
