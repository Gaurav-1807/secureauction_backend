import { db } from '../config/database';
import { sessionRepository } from '../repositories/session.repository';
import { writeAudit } from './audit.service';
import { revokeUserTokens } from './session.service';
import { ApiError } from '../common/problem';

async function count(table: string, where?: (q: import('knex').Knex.QueryBuilder) => void): Promise<number> {
  const q = db(table);
  if (where) where(q);
  const r = await q.count<{ c: number }[]>('* as c');
  return Number(r[0]?.c ?? 0);
}

export async function dashboard() {
  const [users, sellers, verifiedSellers, activeAuctions, completedAuctions, openDisputes, refunds, buyerDefaults, fraudFlags, suspended] = await Promise.all([
    count('users'),
    count('user_roles as ur', (q) => q.join('roles as r', 'r.id', 'ur.role_id').where('r.name', 'SELLER')),
    count('users', (q) => q.where('trust_level', '>=', 2)),
    count('auctions', (q) => q.where('status', 'LIVE')),
    count('auctions', (q) => q.where('status', 'CLOSED')),
    count('disputes', (q) => q.whereNotIn('status', ['RESOLVED', 'REJECTED', 'CLOSED'])),
    count('refunds'),
    count('default_reviews', (q) => q.where('status', 'OPEN')),
    count('fraud_flags', (q) => q.where('status', 'OPEN')),
    count('users', (q) => q.where('status', 'SUSPENDED')),
  ]);
  const heldRow = await db('ledger_accounts').where({ kind: 'ESCROW' }).sum<{ s: number }[]>('balance_minor as s');
  const feesRow = await db('ledger_accounts').where({ owner_type: 'PLATFORM', kind: 'FEES' }).sum<{ s: number }[]>('balance_minor as s');
  const gmvRow = await db('orders').where('status', 'COMPLETED').sum<{ s: number }[]>('item_price_minor as s');
  return {
    users, sellers, verifiedSellers, activeAuctions, completedAuctions, openDisputes, refunds, buyerDefaults, fraudFlags, suspended,
    heldFundsMinor: Number(heldRow[0]?.s ?? 0), platformFeesMinor: Number(feesRow[0]?.s ?? 0), completedGmvMinor: Number(gmvRow[0]?.s ?? 0),
  };
}

/** Paged user directory for the admin console — optional search (email) and status filter. */
const USERS_PAGE = 50;
export async function listUsers(filters: { q?: string; status?: string; cursor?: string }) {
  const query = db('users as u')
    .orderBy('u.id', 'desc')
    .limit(USERS_PAGE + 1)
    .select('u.id as internalId', 'u.public_id as id', 'u.email', 'u.status', 'u.trust_level as trustLevel', 'u.risk_score as riskScore', 'u.reputation_score as reputationScore', 'u.mfa_enabled as mfaEnabled', 'u.last_login_at as lastLoginAt', 'u.created_at as createdAt');
  if (filters.q) query.where('u.email', 'like', `%${filters.q}%`);
  if (filters.status) query.where('u.status', filters.status);
  if (filters.cursor) query.where('u.id', '<', Number(filters.cursor));
  const rows = await query;
  const page = rows.slice(0, USERS_PAGE);
  const nextCursor = rows.length > USERS_PAGE ? String(page[page.length - 1]!.internalId) : null;
  // attach roles per user
  const ids = page.map((r) => r.id);
  const roleRows = ids.length
    ? await db('user_roles as ur').join('users as u', 'u.id', 'ur.user_id').join('roles as r', 'r.id', 'ur.role_id').whereIn('u.public_id', ids).select('u.public_id as uid', 'r.name')
    : [];
  const byUser = new Map<string, string[]>();
  for (const rr of roleRows) { const list = byUser.get(rr.uid) ?? []; list.push(rr.name); byUser.set(rr.uid, list); }
  const users = page.map(({ internalId, ...r }) => { void internalId; return { ...r, mfaEnabled: Boolean(r.mfaEnabled), roles: byUser.get(r.id) ?? [] }; });
  return { users, nextCursor };
}

export async function setUserStatus(adminId: number, userPid: string, action: 'SUSPEND' | 'REINSTATE' | 'FORCE_LOGOUT', reason: string) {
  const u = await db<{ id: number; public_id: string; status: string }>('users').where({ public_id: userPid }).first();
  if (!u) throw ApiError.notFound('User not found');
  if (action === 'SUSPEND') {
    await db('users').where({ id: u.id }).update({ status: 'SUSPENDED' });
    await sessionRepository.revokeAllForUser(u.id, 'admin-suspend');
  } else if (action === 'REINSTATE') {
    await db('users').where({ id: u.id }).update({ status: 'ACTIVE' });
  } else {
    await sessionRepository.revokeAllForUser(u.id, 'admin-force-logout');
  }
  if (action === 'SUSPEND' || action === 'FORCE_LOGOUT') await revokeUserTokens(u.id);
  await writeAudit({ actorUserId: adminId, permission: 'user:manage', action: `user.${action.toLowerCase()}`, entityType: 'user', entityId: u.id, reason });
  return { ok: true, action };
}

const AUDIT_PAGE = 100;
export async function auditLogs(filters: { actor?: string; entityType?: string; from?: string; to?: string; cursor?: string }) {
  const q = db('audit_logs as al')
    .leftJoin('users as u', 'u.id', 'al.actor_user_id')
    .orderBy('al.id', 'desc').limit(AUDIT_PAGE + 1)
    .select('al.id', 'al.actor_user_id as actorUserId', 'u.email as actorEmail', 'al.action', 'al.entity_type as entityType', 'al.entity_id as entityId', 'al.reason', 'al.created_at as createdAt');
  if (filters.actor) q.where('al.actor_user_id', Number(filters.actor));
  if (filters.entityType) q.where('al.entity_type', filters.entityType);
  if (filters.from) q.where('al.created_at', '>=', new Date(filters.from));
  if (filters.to) q.where('al.created_at', '<=', new Date(filters.to));
  if (filters.cursor) q.where('al.id', '<', Number(filters.cursor));
  const rows = await q;
  const logs = rows.slice(0, AUDIT_PAGE);
  const nextCursor = rows.length > AUDIT_PAGE ? String(logs[logs.length - 1]!.id) : null;
  return { logs, nextCursor };
}

export async function report(name: string): Promise<{ filename: string; csv: string }> {
  const toCsv = (rows: Record<string, unknown>[]): string => {
    if (rows.length === 0) return '';
    const cols = Object.keys(rows[0]!);
    const esc = (v: unknown) => {
      let str = String(v ?? '');
      if (/^[=+\-@\t\r]/.test(str)) str = `'${str}`; // neutralise spreadsheet formula injection
      return `"${str.replace(/"/g, '""')}"`;
    };
    return [cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n');
  };
  let rows: Record<string, unknown>[] = [];
  if (name === 'orders') {
    rows = await db('orders').orderBy('id', 'desc').limit(5000).select('public_id as id', 'status', 'item_price_minor', 'seller_fee_minor', 'currency', 'created_at');
  } else if (name === 'disputes') {
    rows = await db('disputes').orderBy('id', 'desc').limit(5000).select('public_id as id', 'reason', 'status', 'resolution', 'created_at');
  } else if (name === 'users') {
    rows = await db('users').orderBy('id', 'desc').limit(5000).select('public_id as id', 'status', 'trust_level', 'risk_score', 'reputation_score', 'created_at');
  } else {
    throw ApiError.notFound('Unknown report');
  }
  return { filename: `${name}.csv`, csv: toCsv(rows) };
}

export async function listFlags() { return db('feature_flags').select('key', 'enabled', 'updated_at'); }
export async function setFlag(key: string, enabled: boolean, adminId: number) {
  await db('feature_flags').insert({ key, enabled }).onConflict('key').merge({ enabled });
  await writeAudit({ actorUserId: adminId, permission: 'settings:write', action: 'feature_flag.updated', entityType: 'feature_flag', entityId: key, newValue: { enabled } });
  return { ok: true };
}
