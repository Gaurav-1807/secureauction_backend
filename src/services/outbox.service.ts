import type { Knex } from 'knex';
import type { Server } from 'socket.io';
import { db } from '../config/database';
import { getIO } from '../config/socket';
import { logger } from '../config/logger';

/** Write a domain event in the same transaction as the state change; returns its id. */
export async function writeOutbox(
  aggregateType: string,
  aggregateId: number,
  eventType: string,
  payload: Record<string, unknown>,
  trx: Knex.Transaction,
): Promise<number> {
  const [id] = await trx('outbox_events').insert({ aggregate_type: aggregateType, aggregate_id: aggregateId, event_type: eventType, payload: JSON.stringify(payload) });
  return id as number;
}

function publishRow(io: Server, eventType: string, payload: Record<string, unknown>): void {
  switch (eventType) {
    case 'auction.bid': {
      // Bidder identities (leaderId/prevLeaderId) are internal and must not reach the public room.
      const { prevLeaderId, leaderId, ...pub } = payload;
      void leaderId;
      io.to(`auction:${payload.auctionId}`).emit('auction:bid', pub);
      if (prevLeaderId) io.to(`user:${prevLeaderId}`).emit('user:outbid', { auctionId: payload.auctionId });
      break;
    }
    case 'auction.extended':
      io.to(`auction:${payload.auctionId}`).emit('auction:extended', payload);
      break;
    case 'auction.closed':
      io.to(`auction:${payload.auctionId}`).emit('auction:closed', payload);
      if (payload.winnerId) io.to(`user:${payload.winnerId}`).emit('user:won', { auctionId: payload.auctionId });
      break;
    default:
      io.to(`auction:${payload.auctionId}`).emit(eventType, payload);
  }
}

/** Publish specific outbox rows (targeted, O(1) per bid — the hot path). */
export async function flushOutbox(ids: number[]): Promise<void> {
  if (ids.length === 0) return;
  const io = getIO();
  if (io) {
    const rows = await db('outbox_events').whereIn('id', ids).whereNull('published_at');
    for (const row of rows) {
      const payload = typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload;
      publishRow(io, row.event_type, payload);
    }
  }
  await db('outbox_events').whereIn('id', ids).update({ published_at: new Date() });
}

/** Fallback relay for stragglers (runs in the worker). */
export async function relayOutbox(limit = 200): Promise<number> {
  const io = getIO();
  const rows = await db('outbox_events').whereNull('published_at').orderBy('id').limit(limit);
  let published = 0;
  for (const row of rows) {
    try {
      if (io) {
        const payload = typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload;
        publishRow(io, row.event_type, payload);
      }
      await db('outbox_events').where({ id: row.id }).update({ published_at: new Date() });
      published++;
    } catch (err) {
      await db('outbox_events').where({ id: row.id }).update({ attempts: (row.attempts ?? 0) + 1, last_error: err instanceof Error ? err.message : String(err) });
      logger.warn('[outbox] publish failed', { id: row.id });
    }
  }
  return published;
}
