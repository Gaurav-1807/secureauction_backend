import type { Knex } from 'knex';
import { db } from '../config/database';
import { getIO } from '../config/socket';
import { logger } from '../config/logger';

/** Transactional (non-opt-outable) notifications pass a trx; others emit in real time. */
export async function notify(
  userId: number,
  type: string,
  title: string,
  body: string,
  data: Record<string, unknown> = {},
  trx?: Knex.Transaction,
): Promise<void> {
  const q = trx ?? db;
  await q('notifications').insert({ user_id: userId, type, title, body, data: JSON.stringify(data) });
  if (!trx) {
    getIO()?.to(`user:${userId}`).emit('notification:new', { type, title, body, data });
    // Email/SMS/Push adapters would fire here, gated by notification_preferences.
    logger.debug('[notify]', { userId, type });
  }
}

export async function list(userId: number, cursor?: string) {
  const q = db('notifications').where({ user_id: userId }).orderBy('id', 'desc').limit(30)
    .select('id', 'type', 'title', 'body', 'data', 'read_at as readAt', 'created_at as createdAt');
  if (cursor) q.where('id', '<', Number(cursor));
  const items = await q;
  return { items, nextCursor: items.length === 30 ? String(items[items.length - 1]!.id) : null };
}
export async function markRead(userId: number, id: number) {
  await db('notifications').where({ id, user_id: userId }).update({ read_at: new Date() });
  return { ok: true };
}
export async function markAllRead(userId: number) {
  await db('notifications').where({ user_id: userId }).whereNull('read_at').update({ read_at: new Date() });
  return { ok: true };
}
export async function getPreferences(userId: number) {
  return db('notification_preferences').where({ user_id: userId }).select('channel', 'category', 'enabled');
}
export async function setPreference(userId: number, channel: string, category: string, enabled: boolean) {
  await db('notification_preferences').insert({ user_id: userId, channel, category, enabled }).onConflict(['user_id', 'channel', 'category']).merge({ enabled });
  return { ok: true };
}
