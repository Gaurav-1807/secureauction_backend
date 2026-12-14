import { db, withTransaction } from '../config/database';
import { ApiError } from '../common/problem';
import { publicId } from '../utils/ids';
import { feeMinor } from '../utils/money';
import { postJournal, orderEscrow, userAvailable, platformFees } from './ledger.service';
import { addRestriction } from './restriction.service';
import { getSetting } from './settings.service';
import { writeAudit } from './audit.service';
import { notify } from './notification.service';

const REASONS = new Set(['NOT_RECEIVED', 'DAMAGED', 'NOT_AS_DESCRIBED', 'COUNTERFEIT', 'PAYMENT_ISSUE', 'OTHER']);
const OPENABLE = ['PAID_HELD', 'SHIPPED', 'DELIVERED', 'INSPECTION'];

export async function openDispute(userId: number, orderPid: string, input: { reason: string; description: string }) {
  if (!REASONS.has(input.reason)) throw ApiError.badRequest('BAD_REASON', 'Unknown dispute reason');
  const days = (await getSetting<{ sellerResponseDays: number }>('order.deadlines', { sellerResponseDays: 3 })).sellerResponseDays ?? 3;
  return withTransaction(async (trx) => {
    const o = await trx('orders').where({ public_id: orderPid }).forUpdate().first();
    if (!o) throw ApiError.notFound('Order not found');
    if (o.buyer_id !== userId && o.seller_id !== userId) throw ApiError.forbidden('Not your order');
    if (!OPENABLE.includes(o.status)) throw ApiError.badRequest('NOT_DISPUTABLE', 'This order cannot be disputed now');
    const respondent = userId === o.buyer_id ? o.seller_id : o.buyer_id;
    const pid = publicId();
    const disputeId = await trx('disputes').insert({
      public_id: pid, order_id: o.id, opened_by: userId, respondent_id: respondent, reason: input.reason, description: input.description,
      status: 'AWAITING_SELLER', seller_response_deadline_at: new Date(Date.now() + days * 86400 * 1000),
    }).then((r) => r[0] as number);
    await trx('orders').where({ id: o.id }).update({ status: 'DISPUTED', version: o.version + 1 });
    await trx('order_events').insert({ order_id: o.id, type: 'disputed', from_status: o.status, to_status: 'DISPUTED', actor_id: userId });
    await trx('dispute_events').insert({ dispute_id: disputeId, type: 'opened', actor_id: userId, payload: JSON.stringify({ reason: input.reason }) });
    await writeAudit({ actorUserId: userId, action: 'dispute.opened', entityType: 'dispute', entityId: disputeId, newValue: { reason: input.reason } }, trx);
    return { id: pid, status: 'AWAITING_SELLER' };
  });
}

async function partyDispute(disputePid: string, userId: number, allowAdmin = false) {
  const d = await db('disputes as d').join('orders as o', 'o.id', 'd.order_id').where('d.public_id', disputePid)
    .select('d.*', 'o.buyer_id', 'o.seller_id').first();
  if (!d) throw ApiError.notFound('Dispute not found');
  const isParty = userId === d.buyer_id || userId === d.seller_id;
  if (!isParty && !allowAdmin) throw ApiError.forbidden('Not a party to this dispute');
  return d;
}

export async function addMessage(userId: number, disputePid: string, body: string, internal = false) {
  const d = await partyDispute(disputePid, userId, internal);
  await db('dispute_messages').insert({ dispute_id: d.id, author_id: userId, body, visibility: internal ? 'INTERNAL' : 'PARTIES' });
  await db('dispute_events').insert({ dispute_id: d.id, type: 'message', actor_id: userId });
  return { ok: true };
}

export async function addEvidence(userId: number, disputePid: string, ev: { storageKey: string; mime: string; size: number; sha256: string; description?: string }) {
  const d = await partyDispute(disputePid, userId);
  await db('dispute_evidence').insert({ dispute_id: d.id, uploaded_by: userId, storage_key: ev.storageKey, mime: ev.mime, size: ev.size, sha256: ev.sha256, description: ev.description ?? null });
  return { ok: true };
}

export async function sellerRespond(sellerId: number, disputePid: string, body: string) {
  const d = await partyDispute(disputePid, sellerId);
  if (d.seller_id !== sellerId) throw ApiError.forbidden('Only the seller can respond');
  await db('dispute_messages').insert({ dispute_id: d.id, author_id: sellerId, body, visibility: 'PARTIES' });
  await db('disputes').where({ id: d.id }).update({ status: 'UNDER_REVIEW' });
  await db('dispute_events').insert({ dispute_id: d.id, type: 'seller_responded', actor_id: sellerId });
  return { status: 'UNDER_REVIEW' };
}

export async function adminAssign(adminId: number, disputePid: string) {
  const d = await db('disputes').where({ public_id: disputePid }).first();
  if (!d) throw ApiError.notFound('Dispute not found');
  await db('disputes').where({ id: d.id }).update({ assigned_to: adminId, status: 'UNDER_REVIEW' });
  return { assignedTo: adminId };
}

type Resolution = 'REFUND_FULL' | 'REFUND_PARTIAL' | 'RELEASE_SELLER' | 'ACCOUNT_ACTION' | 'NO_ACTION';

export async function adminResolve(adminId: number, disputePid: string, resolution: Resolution, opts: { amountMinor?: number; reason: string }) {
  if (!opts.reason || opts.reason.trim().length < 3) throw ApiError.badRequest('REASON_REQUIRED', 'A resolution reason is required');
  const sellerBps = await getSetting<number>('fee.seller_bps', 500);
  return withTransaction(async (trx) => {
    const d = await trx('disputes').where({ public_id: disputePid }).forUpdate().first();
    if (!d) throw ApiError.notFound('Dispute not found');
    if (['RESOLVED', 'REJECTED', 'CLOSED', 'APPEALED'].includes(d.status)) throw ApiError.badRequest('ALREADY_RESOLVED', 'Dispute already resolved');
    const o = await trx('orders').where({ id: d.order_id }).forUpdate().first();
    if (!o) throw ApiError.notFound('Order not found');
    if (!['PAID_HELD', 'SHIPPED', 'DELIVERED', 'INSPECTION', 'DISPUTED'].includes(o.status)) throw ApiError.badRequest('NOT_RESOLVABLE', 'Order is no longer in a resolvable state');
    const itemPrice = Number(o.item_price_minor);
    const buyerFee = Number(o.buyer_fee_minor);
    let orderStatus = o.status;
    let journalId: number | null = null;

    if (resolution === 'REFUND_FULL') {
      journalId = await postJournal(trx, 'REFUND', [
        { account: orderEscrow(o.id), direction: 'DEBIT', amountMinor: itemPrice },
        { account: userAvailable(o.buyer_id), direction: 'CREDIT', amountMinor: itemPrice },
        ...(buyerFee > 0 ? [{ account: platformFees(), direction: 'DEBIT' as const, amountMinor: buyerFee }, { account: userAvailable(o.buyer_id), direction: 'CREDIT' as const, amountMinor: buyerFee }] : []),
      ], { referenceType: 'dispute', referenceId: d.id, description: 'Dispute refund (full)', createdBy: adminId });
      orderStatus = 'REFUNDED';
    } else if (resolution === 'REFUND_PARTIAL') {
      const x = Number(opts.amountMinor ?? 0);
      if (x <= 0 || x >= itemPrice) throw ApiError.badRequest('BAD_AMOUNT', 'Partial refund must be between 0 and the item price');
      const sellerPortion = itemPrice - x;
      const fee = feeMinor(sellerPortion, sellerBps);
      journalId = await postJournal(trx, 'REFUND', [
        { account: orderEscrow(o.id), direction: 'DEBIT', amountMinor: itemPrice },
        { account: userAvailable(o.buyer_id), direction: 'CREDIT', amountMinor: x },
        { account: userAvailable(o.seller_id), direction: 'CREDIT', amountMinor: sellerPortion - fee },
        ...(fee > 0 ? [{ account: platformFees(), direction: 'CREDIT' as const, amountMinor: fee }] : []),
      ], { referenceType: 'dispute', referenceId: d.id, description: 'Dispute refund (partial)', createdBy: adminId });
      orderStatus = 'COMPLETED';
    } else {
      // RELEASE_SELLER / NO_ACTION / ACCOUNT_ACTION → release escrow to the seller net of fee
      const fee = feeMinor(itemPrice, sellerBps);
      journalId = await postJournal(trx, 'ESCROW_RELEASE', [
        { account: orderEscrow(o.id), direction: 'DEBIT', amountMinor: itemPrice },
        { account: userAvailable(o.seller_id), direction: 'CREDIT', amountMinor: itemPrice - fee },
        ...(fee > 0 ? [{ account: platformFees(), direction: 'CREDIT' as const, amountMinor: fee }] : []),
      ], { referenceType: 'dispute', referenceId: d.id, description: 'Dispute release to seller', createdBy: adminId });
      orderStatus = 'COMPLETED';
      if (resolution === 'ACCOUNT_ACTION') {
        await addRestriction({ userId: d.respondent_id ?? d.opened_by, type: 'NO_BID', reason: `Dispute ${disputePid}: ${opts.reason}`, createdBy: adminId }, trx);
      }
    }

    await trx('orders').where({ id: o.id }).update({ status: orderStatus, completed_at: orderStatus === 'COMPLETED' ? new Date() : null, version: o.version + 1 });
    await trx('disputes').where({ id: d.id }).update({
      status: 'RESOLVED', resolution, resolution_amount_minor: opts.amountMinor ?? null, resolution_reason: opts.reason,
      resolved_by: adminId, resolved_at: new Date(), journal_id: journalId, appeal_deadline_at: new Date(Date.now() + 48 * 3600 * 1000),
    });
    await trx('dispute_events').insert({ dispute_id: d.id, type: 'resolved', actor_id: adminId, payload: JSON.stringify({ resolution }) });
    await notify(o.buyer_id, 'dispute.resolved', 'Dispute resolved', `Resolution: ${resolution}`, { disputeId: d.public_id }, trx);
    await notify(o.seller_id, 'dispute.resolved', 'Dispute resolved', `Resolution: ${resolution}`, { disputeId: d.public_id }, trx);
    await writeAudit({ actorUserId: adminId, permission: 'dispute:resolve', action: 'dispute.resolved', entityType: 'dispute', entityId: d.id, newValue: { resolution, amount: opts.amountMinor }, reason: opts.reason }, trx);
    return { status: 'RESOLVED', resolution };
  });
}

export async function appeal(userId: number, disputePid: string) {
  const d = await partyDispute(disputePid, userId);
  if (d.status !== 'RESOLVED') throw ApiError.badRequest('NOT_APPEALABLE', 'Only a resolved dispute can be appealed');
  if (!d.appeal_deadline_at || new Date(d.appeal_deadline_at).getTime() < Date.now()) throw ApiError.badRequest('APPEAL_CLOSED', 'The appeal window has closed');
  await db('disputes').where({ id: d.id }).update({ status: 'APPEALED' });
  await db('dispute_events').insert({ dispute_id: d.id, type: 'appealed', actor_id: userId });
  return { status: 'APPEALED' };
}

export async function getDispute(disputePid: string, userId: number, isAdmin = false) {
  const d = await partyDispute(disputePid, userId, isAdmin);
  const messages = await db('dispute_messages').where({ dispute_id: d.id })
    .modify((q) => { if (!isAdmin) q.where('visibility', 'PARTIES'); })
    .orderBy('id').select('author_id', 'body', 'visibility', 'created_at');
  const evidence = await db('dispute_evidence').where({ dispute_id: d.id }).select('id', 'mime', 'description', 'created_at');
  const mapped = messages.map((m: { author_id: number | null; body: string; created_at: Date }) => ({ body: m.body, createdAt: m.created_at, mine: m.author_id === userId, system: m.author_id == null }));
  return { id: d.public_id, reason: d.reason, status: d.status, resolution: d.resolution, messages: mapped, evidence };
}

export async function adminList(status?: string) {
  const q = db('disputes as d').join('orders as o', 'o.id', 'd.order_id')
    .select('d.public_id as id', 'd.reason', 'd.status', 'd.created_at', 'o.public_id as orderId').orderBy('d.id', 'desc').limit(100);
  if (status) q.where('d.status', status);
  return q;
}
