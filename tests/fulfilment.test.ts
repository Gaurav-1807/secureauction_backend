import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { db, closeDatabaseConnection } from '../src/config/database';
import { closeRedisConnection } from '../src/config/redis';
import { closeBullMQ } from '../src/config/bullmq';
import { publicId } from '../src/utils/ids';
import { topUp } from '../src/services/wallet.service';
import { payOrder } from '../src/services/order.service';
import { addShipment, confirmDelivery, declareDefault, decideDefault } from '../src/services/fulfilment.service';
import { onInspectionDeadline, onPaymentDeadline } from '../src/jobs/order.jobs';

let buyer: number;
let seller: number;
let admin: number;

async function makeOrder(itemPrice: number): Promise<{ pid: string; id: number }> {
  const catId = await db('categories').insert({ slug: `fc${Date.now()}${Math.random()}`, name: 'F' }).then((r) => r[0] as number);
  const productId = await db('products').insert({ public_id: publicId(), seller_id: seller, category_id: catId, status: 'APPROVED' }).then((r) => r[0] as number);
  const versionId = await db('listing_versions').insert({ product_id: productId, version_no: 1, title: 'F', description: 'x', condition: 'USED', estimated_value_minor: itemPrice, currency: 'INR', review_status: 'APPROVED' }).then((r) => r[0] as number);
  const auctionId = await db('auctions').insert({ public_id: publicId(), product_id: productId, listing_version_id: versionId, seller_id: seller, status: 'CLOSED', outcome: 'SOLD', currency: 'INR', start_price_minor: itemPrice, current_price_minor: itemPrice, winner_id: buyer, end_at: new Date() }).then((r) => r[0] as number);
  const pid = publicId();
  const id = await db('orders').insert({ public_id: pid, auction_id: auctionId, buyer_id: buyer, seller_id: seller, currency: 'INR', item_price_minor: itemPrice, buyer_fee_minor: 0, seller_fee_minor: Math.round(itemPrice * 0.05), total_payable_minor: itemPrice, status: 'AWAITING_PAYMENT' }).then((r) => r[0] as number);
  return { pid, id };
}

beforeAll(async () => {
  buyer = await db('users').insert({ public_id: publicId(), email: `fb${Date.now()}@ex.com`, status: 'ACTIVE', trust_level: 2, email_verified_at: new Date(), phone_verified_at: new Date() }).then((r) => r[0] as number);
  seller = await db('users').insert({ public_id: publicId(), email: `fs${Date.now()}@ex.com`, status: 'ACTIVE', trust_level: 4 }).then((r) => r[0] as number);
  admin = await db('users').insert({ public_id: publicId(), email: `fa${Date.now()}@ex.com`, status: 'ACTIVE' }).then((r) => r[0] as number);
  await topUp(buyer, 20_000_000);
});
afterAll(async () => {
  await closeBullMQ();
  await closeDatabaseConnection();
  await closeRedisConnection();
});

describe('fulfilment & inspection', () => {
  it('auto-releases escrow when the inspection deadline passes with no dispute', async () => {
    const { pid, id } = await makeOrder(2_000_000);
    await payOrder(pid, buyer);
    await addShipment(seller, pid, { carrier: 'BlueDart', trackingNumber: 'BD1' });
    await confirmDelivery(buyer, pid);
    let o = await db('orders').where({ id }).first();
    expect(o.status).toBe('INSPECTION');
    await onInspectionDeadline(id); // simulate the scheduled job firing
    o = await db('orders').where({ id }).first();
    expect(o.status).toBe('COMPLETED');
  });

  it('moves an unpaid order to DEFAULT_REVIEW on the payment deadline, and admin can excuse it', async () => {
    const { pid, id } = await makeOrder(1_000_000);
    await onPaymentDeadline(id);
    let o = await db('orders').where({ id }).first();
    expect(o.status).toBe('DEFAULT_REVIEW');
    const dr = await db('default_reviews').where({ order_id: id }).first();
    expect(dr.status).toBe('OPEN');
    await decideDefault(admin, pid, 'EXCUSED', 'first-time buyer, allow retry');
    o = await db('orders').where({ id }).first();
    expect(o.status).toBe('AWAITING_PAYMENT');
  });

  it('lets a buyer declare default before paying', async () => {
    const { pid, id } = await makeOrder(500_000);
    await declareDefault(buyer, pid, 'lost my job');
    const o = await db('orders').where({ id }).first();
    expect(o.status).toBe('DEFAULT_REVIEW');
  });
});
