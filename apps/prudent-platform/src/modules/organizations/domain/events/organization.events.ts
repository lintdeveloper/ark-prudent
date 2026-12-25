import { DomainEvent } from '../../../../domain/base/domain-event.base';
import type { OrganizationId } from '../value-objects';

type Base = { organizationId: string; type: string };
/** A changed field, old and new. */
export type FieldChange = { from: unknown; to: unknown };

export class OrganizationCreated extends DomainEvent<
  OrganizationId,
  Base & { name: string; country: string; registration: string | null; byUserId: string }
> {
  getEventName(): string {
    return 'organization.created';
  }
}
/** Prudent changed the profile: each changed field with its old value, and why. */
export class OrganizationUpdated extends DomainEvent<
  OrganizationId,
  Base & {
    changes: Record<string, FieldChange>;
    reason: string;
    verificationCleared: boolean;
    byUserId: string;
  }
> {
  getEventName(): string {
    return 'organization.updated';
  }
}
/** A member of the organization changed its own contact details. */
export class OrganizationContactUpdated extends DomainEvent<
  OrganizationId,
  Base & { changes: Record<string, FieldChange>; byUserId: string }
> {
  getEventName(): string {
    return 'organization.contact_updated';
  }
}
export class OrganizationVerified extends DomainEvent<
  OrganizationId,
  Base & { reference: string; previousReference: string | null; byUserId: string }
> {
  getEventName(): string {
    return 'organization.verified';
  }
}
export class OrganizationStatusChanged extends DomainEvent<
  OrganizationId,
  Base & { from: string; to: string; reason: string; byUserId: string }
> {
  getEventName(): string {
    return `organization.${this.payload.to === 'active' ? 'reactivated' : this.payload.to}`;
  }
}
