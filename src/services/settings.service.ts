import { db, withTransaction } from '../config/database';
import { writeAudit } from './audit.service';

function parseValue(v: unknown): unknown {
  if (typeof v === 'string') {
    try { return JSON.parse(v); } catch { return v; }
  }
  return v;
}

export async function getSetting<T = unknown>(key: string, fallback?: T): Promise<T> {
  const row = await db<{ key: string; value: unknown }>('system_settings').where({ key }).first();
  if (!row) return fallback as T;
  return parseValue(row.value) as T;
}

export async function getAllSettings(): Promise<Record<string, unknown>> {
  const rows = await db('system_settings').select('key', 'value', 'description');
  const out: Record<string, unknown> = {};
  for (const r of rows) out[r.key] = { value: parseValue(r.value), description: r.description };
  return out;
}

export async function setSetting(
  key: string,
  value: unknown,
  changedBy: number,
  reason: string,
  description?: string,
): Promise<void> {
  await withTransaction(async (trx) => {
    const existing = await trx<{ key: string; value: unknown }>('system_settings').where({ key }).first();
    const serialized = JSON.stringify(value);
    if (existing) {
      await trx('system_settings').where({ key }).update({ value: serialized, updated_by: changedBy });
    } else {
      await trx('system_settings').insert({ key, value: serialized, description: description ?? null, updated_by: changedBy });
    }
    await trx('system_settings_history').insert({
      key,
      old_value: existing ? JSON.stringify(parseValue(existing.value)) : null,
      new_value: serialized,
      changed_by: changedBy,
      reason,
    });
    await writeAudit({ actorUserId: changedBy, permission: 'settings:write', action: 'settings.updated', entityType: 'setting', entityId: key, newValue: value, reason }, trx);
  });
}
