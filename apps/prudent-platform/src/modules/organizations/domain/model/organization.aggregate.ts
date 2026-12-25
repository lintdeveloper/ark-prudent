import type { RegistrationType } from '@ark-prudent/contracts';
import { AggregateRoot } from '../../../../domain/base/aggregate-root.base';
import { ApiException } from '../../../../infrastructure/api-exception';
import {
  type FieldChange,
  OrganizationContactUpdated,
  OrganizationCreated,
  OrganizationStatusChanged,
  OrganizationUpdated,
  OrganizationVerified,
} from '../events';
import { OrganizationId } from '../value-objects';

export type CounterpartyType = 'investor' | 'investee';
export type OrganizationStatus = 'active' | 'suspended' | 'archived';
export type Contact = { name?: string | null; email?: string | null; phone?: string | null };

export interface OrganizationSnapshot {
  id: string;
  tenantId: string;
  type: 'prudent' | CounterpartyType;
  name: string;
  tradingName: string | null;
  country: string;
  registrationType: RegistrationType | null;
  registrationNumber: string | null;
  taxId: string | null;
  address: string | null;
  contactName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  commodities: string[];
  status: OrganizationStatus;
  verifiedAt: Date | null;
  verifiedByUserId: string | null;
  verificationReference: string | null;
  createdByUserId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

type State = Omit<OrganizationSnapshot, 'id' | 'createdAt' | 'updatedAt'>;

/** The fields Prudent may change on a profile, as a request names them. `null` clears one. */
export type ProfileChanges = {
  name?: string;
  tradingName?: string | null;
  country?: string;
  registrationType?: RegistrationType | null;
  registrationNumber?: string | null;
  taxId?: string | null;
  address?: string | null;
  contact?: Contact;
  commodities?: string[];
};

/** What a profile records, by the name the audit and the API use. */
const PROFILE_FIELDS = {
  name: 'name',
  tradingName: 'tradingName',
  country: 'country',
  registrationType: 'registrationType',
  registrationNumber: 'registrationNumber',
  taxId: 'taxId',
  address: 'address',
  'contact.name': 'contactName',
  'contact.email': 'contactEmail',
  'contact.phone': 'contactPhone',
  commodities: 'commodities',
} as const satisfies Record<string, keyof State>;
/** A verification vouches for these: change one and it no longer holds. */
const VERIFIED_FACTS = ['name', 'registrationType', 'registrationNumber', 'country'] as const;

/**
 * An investee or investor as Prudent records it (ADR-031).
 *
 * - A Nigerian investee is identified by its CAC registration: a type and a number together,
 *   because RC, BN and IT numbers overlap. A CAC registration is Nigerian by definition.
 * - Only an investee trades commodities.
 * - A verification records an outcome (who, when, a reference), never the documents or personal
 *   identifiers behind it; changing a fact it vouched for clears it.
 * - Active, suspended (no new transactions, members locked out, reversible) or archived (read-only
 *   for good, only when nothing it is party to is still owed). Never deleted.
 * - Prudent changes the profile with a reason; a member changes only its own contact details.
 */
export class Organization extends AggregateRoot<OrganizationId> {
  private constructor(
    id: OrganizationId,
    private state: State,
    createdAt: Date,
    updatedAt: Date,
  ) {
    super(id, createdAt, updatedAt);
  }

  static create(input: {
    tenantId: string;
    type: CounterpartyType;
    name: string;
    tradingName?: string;
    country: string;
    registrationType?: RegistrationType;
    registrationNumber?: string;
    taxId?: string;
    address?: string;
    contact?: Contact;
    commodities?: string[];
    byUserId: string;
    now: Date;
  }): Organization {
    const state: State = {
      tenantId: input.tenantId,
      type: input.type,
      name: input.name.trim(),
      tradingName: clean(input.tradingName),
      country: input.country,
      registrationType: input.registrationType ?? null,
      registrationNumber: input.registrationNumber ?? null,
      taxId: clean(input.taxId),
      address: clean(input.address),
      contactName: clean(input.contact?.name),
      contactEmail: clean(input.contact?.email)?.toLowerCase() ?? null,
      contactPhone: clean(input.contact?.phone),
      commodities: normaliseCommodities(input.commodities ?? []),
      status: 'active',
      verifiedAt: null,
      verifiedByUserId: null,
      verificationReference: null,
      createdByUserId: input.byUserId,
    };
    requireWellFormed(state);
    const org = new Organization(OrganizationId.create(), state, input.now, input.now);
    org.addDomainEvent(
      new OrganizationCreated(org.id, {
        ...org.base(),
        name: state.name,
        country: state.country,
        registration: registrationLabel(state),
        byUserId: input.byUserId,
      }),
    );
    return org;
  }

  static fromPersistence(s: OrganizationSnapshot): Organization {
    const { id, createdAt, updatedAt, ...state } = s;
    return new Organization(OrganizationId.fromPersistence(id), state, createdAt, updatedAt);
  }

  get type(): OrganizationSnapshot['type'] {
    return this.state.type;
  }
  get status(): OrganizationStatus {
    return this.state.status;
  }
  get name(): string {
    return this.state.name;
  }

  /** Prudent's change to the profile. Records only what changed, with the reason. */
  update(changes: ProfileChanges, reason: string, byUserId: string, now: Date): void {
    this.requireChangeable();
    const next: State = { ...this.state };
    if (changes.name !== undefined) next.name = changes.name.trim();
    if (changes.tradingName !== undefined) next.tradingName = clean(changes.tradingName);
    if (changes.country !== undefined) next.country = changes.country;
    if (changes.registrationType !== undefined) next.registrationType = changes.registrationType;
    if (changes.registrationNumber !== undefined) next.registrationNumber = changes.registrationNumber;
    if (changes.taxId !== undefined) next.taxId = clean(changes.taxId);
    if (changes.address !== undefined) next.address = clean(changes.address);
    if (changes.contact) applyContact(next, changes.contact);
    if (changes.commodities !== undefined) next.commodities = normaliseCommodities(changes.commodities);
    const diff = differences(this.state, next);
    if (Object.keys(diff).length === 0)
      throw invalidField('reason', 'Nothing would change: every value given is the current one.');
    requireWellFormed(next);
    const verificationCleared =
      this.state.verifiedAt !== null && VERIFIED_FACTS.some((f) => next[f] !== this.state[f]);
    if (verificationCleared) {
      next.verifiedAt = null;
      next.verifiedByUserId = null;
      next.verificationReference = null;
    }
    this.state = next;
    this.touch(now);
    this.addDomainEvent(
      new OrganizationUpdated(this.id, {
        ...this.base(),
        changes: diff,
        reason: reason.trim(),
        verificationCleared,
        byUserId,
      }),
    );
  }

  /** A member keeping its own organization's contact details current. */
  updateContact(contact: Contact, byUserId: string, now: Date): void {
    this.requireChangeable();
    const next: State = { ...this.state };
    applyContact(next, contact);
    const diff = differences(this.state, next);
    if (Object.keys(diff).length === 0)
      throw invalidField('contact', 'Nothing would change: every value given is the current one.');
    this.state = next;
    this.touch(now);
    this.addDomainEvent(new OrganizationContactUpdated(this.id, { ...this.base(), changes: diff, byUserId }));
  }

  /** Record that Prudent checked the company against the register, and where that check is filed. */
  verify(reference: string, byUserId: string, now: Date): void {
    this.requireChangeable();
    const previousReference = this.state.verificationReference;
    this.state = {
      ...this.state,
      verifiedAt: now,
      verifiedByUserId: byUserId,
      verificationReference: reference.trim(),
    };
    this.touch(now);
    this.addDomainEvent(
      new OrganizationVerified(this.id, {
        ...this.base(),
        reference: reference.trim(),
        previousReference,
        byUserId,
      }),
    );
  }

  suspend(reason: string, byUserId: string, now: Date): void {
    this.moveTo('suspended', ['active'], reason, byUserId, now);
  }

  reactivate(reason: string, byUserId: string, now: Date): void {
    this.moveTo('active', ['suspended'], reason, byUserId, now);
  }

  /** `owesPrincipal`: whether any transaction it is party to still has principal outstanding. */
  archive(owesPrincipal: boolean, reason: string, byUserId: string, now: Date): void {
    if (owesPrincipal && this.state.status !== 'archived')
      throw new ApiException('organization_has_outstanding_principal', {
        message: `${this.state.name} is party to a transaction with principal still outstanding, so it cannot be archived.`,
      });
    this.moveTo('archived', ['active', 'suspended'], reason, byUserId, now);
  }

  toSnapshot(): OrganizationSnapshot {
    return {
      id: this.id.value,
      ...this.state,
      commodities: [...this.state.commodities],
      createdAt: this.createdAt,
      updatedAt: this.updatedAt,
    };
  }

  private moveTo(
    to: OrganizationStatus,
    from: OrganizationStatus[],
    reason: string,
    byUserId: string,
    now: Date,
  ): void {
    if (this.state.type === 'prudent')
      throw new ApiException('forbidden', { message: "Prudent's own organization always stays active." });
    this.requireChangeable();
    if (this.state.status === to)
      throw new ApiException('organization_status_unchanged', {
        message: `${this.state.name} is already ${to}.`,
      });
    if (!from.includes(this.state.status))
      throw new ApiException('organization_status_unchanged', {
        message: `${this.state.name} is ${this.state.status}, so it cannot become ${to}.`,
      });
    const previous = this.state.status;
    this.state = { ...this.state, status: to };
    this.touch(now);
    this.addDomainEvent(
      new OrganizationStatusChanged(this.id, {
        ...this.base(),
        from: previous,
        to,
        reason: reason.trim(),
        byUserId,
      }),
    );
  }

  private requireChangeable(): void {
    if (this.state.status === 'archived')
      throw new ApiException('organization_archived', {
        message: `${this.state.name} is archived, so it cannot be changed.`,
      });
  }

  private base() {
    return { organizationId: this.id.value, type: this.state.type };
  }
}

function clean(v: string | null | undefined): string | null {
  const t = v?.trim();
  return t ? t : null;
}

function applyContact(next: State, contact: Contact): void {
  if (contact.name !== undefined) next.contactName = clean(contact.name);
  if (contact.email !== undefined) next.contactEmail = clean(contact.email)?.toLowerCase() ?? null;
  if (contact.phone !== undefined) next.contactPhone = clean(contact.phone);
}

/** Trimmed, one of each regardless of case, in the order given. */
function normaliseCommodities(list: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    const c = raw.trim();
    if (c && !seen.has(c.toLowerCase())) {
      seen.add(c.toLowerCase());
      out.push(c);
    }
  }
  return out;
}

function differences(before: State, after: State): Record<string, FieldChange> {
  const diff: Record<string, FieldChange> = {};
  for (const [label, key] of Object.entries(PROFILE_FIELDS)) {
    const from = before[key];
    const to = after[key];
    const same =
      Array.isArray(from) && Array.isArray(to) ? from.join('\u0000') === to.join('\u0000') : from === to;
    if (!same) diff[label] = { from, to };
  }
  return diff;
}

function requireWellFormed(s: State): void {
  if ((s.registrationType === null) !== (s.registrationNumber === null))
    throw invalidField(
      s.registrationType === null ? 'registrationType' : 'registrationNumber',
      'A CAC registration is a type and a number together.',
    );
  if (s.registrationType !== null && s.country !== 'NG')
    throw invalidField('registrationType', 'A CAC registration belongs to a Nigerian company.');
  if (s.type === 'investee' && s.country === 'NG' && s.registrationType === null)
    throw invalidField('registrationNumber', 'A Nigerian investee is identified by its CAC registration.');
  if (s.type !== 'investee' && s.commodities.length > 0)
    throw invalidField('commodities', 'Only an investee trades commodities.');
}

function registrationLabel(s: State): string | null {
  return s.registrationType ? `${s.registrationType} ${s.registrationNumber}` : null;
}

function invalidField(field: string, message: string): ApiException {
  return new ApiException('validation_failed', {
    message: '1 field needs attention.',
    fields: [{ field, code: 'invalid_value', message }],
  });
}
