import { db } from '../config/database';

/** Record every read of a PII field, for audit and privacy compliance. */
export async function logPiiAccess(
  actorUserId: number | undefined,
  subjectUserId: number,
  field: string,
  reason: string,
  requestId?: string,
): Promise<void> {
  await db('pii_access_logs').insert({
    actor_user_id: actorUserId ?? null,
    subject_user_id: subjectUserId,
    field,
    reason,
    request_id: requestId ?? null,
  });
}
