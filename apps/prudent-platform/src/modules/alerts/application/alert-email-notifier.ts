import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { Role } from '@ark-prudent/auth';
import {
  ALERT_EMAIL_EVENT_TYPE,
  type AlertEmailRequestedPayload,
  type OrganizationType,
} from '@ark-prudent/contracts';
import {
  type Tx,
  enqueueOutboxEvent,
  organizationScope,
  setOrganizationContext,
  tenantScope,
} from '@ark-prudent/database';
import { PLATFORM_CONFIG, type PlatformConfig } from '../../../config/config';
import { portalUrlFor } from '../../identity/infrastructure/portal-urls';
import type { Member } from '../../organizations/domain/membership';
import { readAlerts } from '../infrastructure/persistence/alert-read';

type Subscriber = { userId: string; organizationId: string; email: string; displayName: string };

/** A stand-in role per organization type: reading an alert depends on the organization, not the role. */
const READER_ROLE: Record<OrganizationType, Role> = {
  prudent: 'prudent_analyst',
  investor: 'investor',
  investee: 'investee',
};

/**
 * Queues the emails for an alert that has just been raised (ADR-041), in the transaction that raised
 * it: no alert, no email, and the worker delivers each one at least once.
 *
 * Who is emailed: people who turned alert emails on (prudent_alert_email_subscribers), and of those
 * only the ones whose organization can READ the alert. That is decided by reading the alert exactly
 * as `GET /v1/alerts/:id` reads it for a member of that organization: the transaction narrowed to
 * the organization (so the risk_alerts and transactions policies apply), then the same query with
 * the same visibility predicate. There is no second definition of who may see an alert to drift.
 *
 * One outbox event per recipient: the worker's inbox makes each a no-op on redelivery, so a person is
 * emailed at most once per alert whatever happens to the others.
 */
@Injectable()
export class AlertEmailNotifier {
  constructor(@Inject(PLATFORM_CONFIG) private readonly config: PlatformConfig) {}

  /** Returns how many emails were queued. The transaction's organization scope is restored after. */
  async alertRaised(tx: Tx, tenantId: string, alertId: string): Promise<number> {
    const subscribers = await tx.$queryRaw<Subscriber[]>`
      SELECT user_id::text AS "userId", organization_id::text AS "organizationId", email,
             display_name AS "displayName"
        FROM prudent_alert_email_subscribers()`;
    if (subscribers.length === 0) return 0;

    const byOrganization = new Map<string, Subscriber[]>();
    for (const s of subscribers)
      byOrganization.set(s.organizationId, [...(byOrganization.get(s.organizationId) ?? []), s]);

    const [setting] = await tx.$queryRaw<{ acting: string | null }[]>`
      SELECT current_setting('app.organization_id', true) AS acting`;
    const acting = setting?.acting || null;
    const tenant = tenantScope(tenantId);
    let queued = 0;
    // No `finally`: if anything below throws, the whole transaction (the alert included) rolls back,
    // and a statement on an aborted transaction would only hide the original error.
    for (const [organizationId, people] of byOrganization) {
      await setOrganizationContext(tx, organizationScope(tenant, organizationId));
      // Null unless the organization is active in this tenant: a suspended organization reads nothing.
      const [org] = await tx.$queryRaw<{ type: OrganizationType | null }[]>`
        SELECT prudent_current_org_type() AS type`;
      const type = org?.type;
      if (!type) continue;
      const reader: Member = {
        userId: people[0]!.userId,
        externalId: 'system:alert-email',
        displayName: '',
        role: READER_ROLE[type],
        organization: { id: organizationId, type, name: '', status: 'active', createdAt: '' },
      };
      const [alert] = await readAlerts(tx, reader, { id: alertId });
      if (!alert) continue;
      const portal = portalUrlFor(this.config, type);
      for (const person of people) {
        const payload: AlertEmailRequestedPayload = {
          to: person.email,
          displayName: person.displayName,
          alertId,
          rule: alert.rule,
          severity: alert.severity,
          transactionReference: alert.transactionReference,
          raisedAt: alert.raisedAt,
          alertLink: `${portal}/alerts/${alertId}`,
          settingsLink: `${portal}/notifications`,
        };
        await enqueueOutboxEvent(tx, {
          id: randomUUID(),
          type: ALERT_EMAIL_EVENT_TYPE,
          schemaVersion: 1,
          tenantId,
          occurredAt: new Date().toISOString(),
          correlationId: alertId,
          actor: { kind: 'system', id: 'alert-email' },
          payload,
        });
        queued++;
      }
    }
    if (acting) await setOrganizationContext(tx, organizationScope(tenant, acting));
    else await tx.$queryRaw`SELECT set_config('app.organization_id', '', true)`;
    return queued;
  }
}
