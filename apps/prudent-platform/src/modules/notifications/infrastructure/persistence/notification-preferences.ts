import type { NotificationPreferences } from '@ark-prudent/contracts';
import type { Tx } from '@ark-prudent/database';

/**
 * Names the acting person for the rest of the transaction (`app.user_id`, transaction-local), which
 * the notification_preferences policy reads: a person sees and changes only their own row
 * (ADR-041). Called after the membership is resolved, with the resolved user, never a request field.
 */
export async function actAsPerson(tx: Tx, userId: string): Promise<void> {
  await tx.$queryRaw`SELECT set_config('app.user_id', ${userId}, true)`;
}

/** The caller's own preferences; the defaults (everything off) when they have never chosen. */
export async function readOwnPreferences(tx: Tx, userId: string): Promise<NotificationPreferences> {
  const [row] = await tx.$queryRaw<{ alertEmails: boolean }[]>`
    SELECT alert_emails AS "alertEmails" FROM notification_preferences WHERE user_id = ${userId}::uuid`;
  return { alertEmails: row?.alertEmails ?? false };
}

export async function writeOwnPreferences(
  tx: Tx,
  tenantId: string,
  userId: string,
  prefs: NotificationPreferences,
): Promise<NotificationPreferences> {
  const [row] = await tx.$queryRaw<{ alertEmails: boolean }[]>`
    INSERT INTO notification_preferences (user_id, tenant_id, alert_emails, updated_at)
    VALUES (${userId}::uuid, ${tenantId}::uuid, ${prefs.alertEmails}, now())
    ON CONFLICT (user_id) DO UPDATE SET alert_emails = EXCLUDED.alert_emails, updated_at = now()
    RETURNING alert_emails AS "alertEmails"`;
  return { alertEmails: row!.alertEmails };
}
