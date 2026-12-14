import { db, withTransaction } from '../config/database';
import { ApiError } from '../common/problem';
import { publicId } from '../utils/ids';
import { assertOrderTransition } from '../models/state-machines';
import { writeAudit } from './audit.service';
import { releaseToSeller } from './order.service';
import { scheduleOrderDeadline } from '../jobs/order.jobs';
import { getSetting } from './settings.service';
import { onBuyerDefault } from './risk.service';
import { postJournal, userHeld, userAvailable, platformFees } from './ledger.service';

/** Seller records the shipment. PAID_HELD -> SHIPPED. */
export async function addShipment(sellerId: number, orderPid: string, input: { carrier: string; trackingNumber: string; trackingUrl?: string }) {
  return withTransaction(async (trx) => {
    const o = await trx('orders').where({ public_id: orderPid }).forUpdate().first();
    if (!o) throw ApiError.notFound('Order not found');
    if (o.seller_id !== sellerId) throw ApiError.forbidden('Not your order');
    assertOrderTransition(o.status, 'SHIPPED');
    await trx('shipments').insert({ order_id: o.id, carrier: input.carrier, tracking_number: input.trackingNumber, tracking_url: input.trackingUrl ?? null, status: 'SHIPPED', shipped_at: new Date() })
      .onConflict('order_id').merge({ carrier: input.carrier, tracking_number: input.trackingNumber, status: 'SHIPPED', shipped_at: new Date() });
    await trx('orders').where({ id: o.id }).update({ status: 'SHIPPED', version: o.version + 1 });
    await trx('order_events').insert({ order_id: o.id, type: 'shipped', from_status: o.status, to_status: 'SHIPPED', actor_id: sellerId });
    await writeAudit({ actorUserId: sellerId, action: 'order.shipped', entityType: 'order', entityId: o.id }, trx);
    return { status: 'SHIPPED' };
  });
}

/** Buyer confirms receipt -> INSPECTION window opens; schedule the auto-release deadline. */
export async function confirmDelivery(buyerId: number, orderPid: string) {
  const inspectionDays = (await getSetting<{ inspectionDays: number }>('order.deadlines', { inspectionDays: 3 })).inspectionDays ?? 3;
  const res = await withTransaction(async (trx) => {
    const o = await trx('orders').where({ public_id: orderPid }).forUpdate().first();
    if (!o) throw ApiError.notFound('Order not found');
    if (o.buyer_id !== buyerId) throw ApiError.forbidden('Not your order');
    if (!['SHIPPED', 'DELIVERED'].includes(o.status)) throw ApiError.badRequest('NOT_DELIVERABLE', 'Order is not awaiting delivery confirmation');
    const inspectionDeadline = new Date(Date.now() + inspectionDays * 86400 * 1000);
    await trx('shipments').where({ order_id: o.id }).update({ status: 'DELIVERED', delivered_at: new Date() });
    await trx('orders').where({ id: o.id }).update({ status: 'INSPECTION', inspection_deadline_at: inspectionDeadline, version: o.version + 1 });
    await trx('order_events').insert({ order_id: o.id, type: 'delivered', from_status: o.status, to_status: 'INSPECTION', actor_id: buyerId });
    await writeAudit({ actorUserId: buyerId, action: 'order.delivered', entityType: 'order', entityId: o.id }, trx);
    return { orderId: o.id, inspectionDeadline };
  });
  await scheduleOrderDeadline(res.orderId, 'inspection', res.inspectionDeadline);
  return { status: 'INSPECTION', inspectionDeadlineAt: res.inspectionDeadline.toISOString() };
}

/** Buyer accepts the item during inspection -> immediate release to seller. */
export async function acceptItem(buyerId: number, orderPid: string) {
  const o = await db('orders').where({ public_id: orderPid }).first();
  if (!o) throw ApiError.notFound('Order not found');
  if (o.buyer_id !== buyerId) throw ApiError.forbidden('Not your order');
  if (o.status !== 'INSPECTION') throw ApiError.badRequest('NOT_INSPECTABLE', 'Order is not in the inspection window');
  return releaseToSeller(orderPid, buyerId);
}

/** Buyer declares they cannot pay -> DEFAULT_REVIEW. */
export async function declareDefault(buyerId: number, orderPid: string, reason: string) {
  const orderId = await withTransaction(async (trx) => {
    const o = await trx('orders').where({ public_id: orderPid }).forUpdate().first();
    if (!o) throw ApiError.notFound('Order not found');
    if (o.buyer_id !== buyerId) throw ApiError.forbidden('Not your order');
    assertOrderTransition(o.status, 'DEFAULT_REVIEW');
    await trx('orders').where({ id: o.id }).update({ status: 'DEFAULT_REVIEW', version: o.version + 1 });
    await trx('default_reviews').insert({ order_id: o.id, buyer_id: buyerId, claimed_reason: reason, status: 'OPEN' });
    await trx('order_events').insert({ order_id: o.id, type: 'default_declared', from_status: o.status, to_status: 'DEFAULT_REVIEW', actor_id: buyerId, payload: JSON.stringify({ reason }) });
    await writeAudit({ actorUserId: buyerId, action: 'order.default_declared', entityType: 'order', entityId: o.id, reason }, trx);
    return o.id;
  });
  await onBuyerDefault(buyerId, orderId).catch(() => undefined);
  return { status: 'DEFAULT_REVIEW' };
}

/** Admin decides a default review. Deposit forfeiture never happens automatically — always here, with a reason. */
export async function decideDefault(adminId: number, orderPid: string, decision: 'EXCUSED' | 'DEPOSIT_FORFEITED' | 'CANCELLED', notes: string) {
  if (!notes || notes.trim().length < 3) throw ApiError.badRequest('REASON_REQUIRED', 'A decision note is required');
  return withTransaction(async (trx) => {
    const o = await trx('orders').where({ public_id: orderPid }).forUpdate().first();
    if (!o || o.status !== 'DEFAULT_REVIEW') throw ApiError.badRequest('NOT_IN_REVIEW', 'Order is not in default review');
    const depositHold = await trx('holds').where({ user_id: o.buyer_id, auction_id: o.auction_id, purpose: 'DEPOSIT', status: 'ACTIVE' }).first();
    if (decision === 'EXCUSED') {
      const newDeadline = new Date(Date.now() + 48 * 3600 * 1000);
      await trx('orders').where({ id: o.id }).update({ status: 'AWAITING_PAYMENT', payment_deadline_at: newDeadline, version: o.version + 1 });
    } else if (decision === 'DEPOSIT_FORFEITED') {
      if (depositHold) {
        await postJournal(trx, 'FORFEIT', [
          { account: userHeld(o.buyer_id), direction: 'DEBIT', amountMinor: Number(depositHold.amount_minor) },
          { account: platformFees(), direction: 'CREDIT', amountMinor: Number(depositHold.amount_minor) },
        ], { referenceType: 'order', referenceId: o.id, description: 'Deposit forfeited on default', createdBy: adminId });
        await trx('holds').where({ id: depositHold.id }).update({ status: 'FORFEITED', released_at: new Date() });
      }
      await trx('orders').where({ id: o.id }).update({ status: 'CANCELLED', cancel_reason: 'default: DEPOSIT_FORFEITED', version: o.version + 1 });
    } else {
      if (depositHold) {
        await postJournal(trx, 'RELEASE_HOLD', [
          { account: userHeld(o.buyer_id), direction: 'DEBIT', amountMinor: Number(depositHold.amount_minor) },
          { account: userAvailable(o.buyer_id), direction: 'CREDIT', amountMinor: Number(depositHold.amount_minor) },
        ], { referenceType: 'order', referenceId: o.id, description: 'Deposit returned (default cancelled)', createdBy: adminId });
        await trx('holds').where({ id: depositHold.id }).update({ status: 'RELEASED', released_at: new Date() });
      }
      await trx('orders').where({ id: o.id }).update({ status: 'CANCELLED', cancel_reason: 'default: CANCELLED', version: o.version + 1 });
    }
    await trx('default_reviews').where({ order_id: o.id }).whereNull('decided_at').update({ status: decision, decided_by: adminId, decided_at: new Date(), notes });
    await trx('order_events').insert({ order_id: o.id, type: 'default_decided', to_status: decision === 'EXCUSED' ? 'AWAITING_PAYMENT' : 'CANCELLED', actor_id: adminId, payload: JSON.stringify({ decision }) });
    await writeAudit({ actorUserId: adminId, permission: 'default:decide', action: 'order.default_decided', entityType: 'order', entityId: o.id, newValue: { decision }, reason: notes }, trx);
    return { decision };
  });
}
