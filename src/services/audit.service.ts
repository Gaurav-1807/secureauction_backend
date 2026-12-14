import type { Knex } from 'knex';
import { db } from '../config/database';
import { sha256 } from '../common/crypto';

export interface AuditEntry {
  actorUserId?: number;
  actorRole?: string;
  permission?: string;
  action: string;
  entityType?: string;
  entityId?: string | number;
  oldValue?: unknown;
  newValue?: unknown;
  reason?: string;
  ip?: string;
  userAgent?: string;
  requestId?: string;
}

/** Append an audit row with a tamper-evident hash chain. Uses `trx` when given. */
export async function writeAudit(entry: AuditEntry, trx?: Knex.Transaction): Promise<void> {
  const q = trx ?? db;
  const last = await q<{ hash: string }>('audit_logs').orderBy('id', 'desc').first();
  const prevHash = last?.hash ?? '';
  const payload = JSON.stringify({
    a: entry.action,
    actor: entry.actorUserId,
    et: entry.entityType,
    eid: entry.entityId ? String(entry.entityId) : undefined,
    nv: entry.newValue,
    at: Date.now(),
  });
  const hash = sha256(prevHash + payload);
  await q('audit_logs').insert({
    actor_user_id: entry.actorUserId ?? null,
    actor_role: entry.actorRole ?? null,
    permission: entry.permission ?? null,
    action: entry.action,
    entity_type: entry.entityType ?? null,
    entity_id: entry.entityId != null ? String(entry.entityId) : null,
    old_value: entry.oldValue != null ? JSON.stringify(entry.oldValue) : null,
    new_value: entry.newValue != null ? JSON.stringify(entry.newValue) : null,
    reason: entry.reason ?? null,
    ip: entry.ip ?? null,
    user_agent: entry.userAgent ?? null,
    request_id: entry.requestId ?? null,
    prev_hash: prevHash || null,
    hash,
  });
}
