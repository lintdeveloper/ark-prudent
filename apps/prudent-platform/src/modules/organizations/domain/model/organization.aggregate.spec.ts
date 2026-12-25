import { describe, expect, it } from 'vitest';
import { ApiException } from '../../../../infrastructure/api-exception';
import { Organization } from './organization.aggregate';

const now = new Date('2026-12-26T09:00:00Z');
const investee = {
  tenantId: 'tenant-1',
  type: 'investee' as const,
  name: '  Kano Grains Ltd ',
  country: 'NG',
  registrationType: 'RC' as const,
  registrationNumber: '1234567',
  byUserId: 'user-analyst',
  now,
};
const failure = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    if (e instanceof ApiException) return { code: e.code, field: e.details.fields?.[0]?.field };
    throw e;
  }
  throw new Error('expected a refusal');
};

describe('Organization.create', () => {
  it('records an active investee, trimmed, with commodities de-duplicated, and one event', () => {
    const org = Organization.create({
      ...investee,
      commodities: [' Sesame', 'sesame', 'Soybeans '],
      contact: { email: ' Ops@Kano.Example ' },
    });
    expect(org.toSnapshot()).toMatchObject({
      name: 'Kano Grains Ltd',
      status: 'active',
      commodities: ['Sesame', 'Soybeans'],
      contactEmail: 'ops@kano.example',
      verifiedAt: null,
    });
    const [event] = org.pullDomainEvents();
    expect(event!.getEventName()).toBe('organization.created');
    expect(event!.payload).toMatchObject({ registration: 'RC 1234567', type: 'investee' });
  });

  it('identifies a Nigerian investee by its CAC registration: type and number together', () => {
    expect(
      failure(() =>
        Organization.create({ ...investee, registrationType: undefined, registrationNumber: undefined }),
      ).field,
    ).toBe('registrationNumber');
    expect(failure(() => Organization.create({ ...investee, registrationType: undefined })).field).toBe(
      'registrationType',
    );
    expect(failure(() => Organization.create({ ...investee, registrationNumber: undefined })).field).toBe(
      'registrationNumber',
    );
  });

  it('gives a CAC registration only to a Nigerian company, and commodities only to an investee', () => {
    expect(failure(() => Organization.create({ ...investee, type: 'investor', country: 'GB' })).field).toBe(
      'registrationType',
    );
    const foreign = Organization.create({
      ...investee,
      type: 'investor',
      country: 'GB',
      registrationType: undefined,
      registrationNumber: undefined,
    });
    expect(foreign.toSnapshot().registrationType).toBeNull();
    expect(
      failure(() => Organization.create({ ...investee, type: 'investor', commodities: ['Sesame'] })).field,
    ).toBe('commodities');
  });
});

describe('Organization.update', () => {
  it('records only what changed, the old value, and the reason', () => {
    const org = Organization.create({ ...investee, tradingName: 'KG' });
    org.pullDomainEvents();
    org.update(
      { tradingName: 'Kano Grains', address: '12 Bompai Road, Kano', name: 'Kano Grains Ltd' },
      ' New letterhead ',
      'u',
      now,
    );
    const [event] = org.pullDomainEvents();
    expect(event!.getEventName()).toBe('organization.updated');
    expect(event!.payload).toMatchObject({
      changes: {
        tradingName: { from: 'KG', to: 'Kano Grains' },
        address: { from: null, to: '12 Bompai Road, Kano' },
      },
      reason: 'New letterhead',
      verificationCleared: false,
    });
    expect(Object.keys((event!.payload as { changes: object }).changes).sort()).toEqual([
      'address',
      'tradingName',
    ]);
  });

  it('refuses a change of nothing, and a change that breaks the profile', () => {
    const org = Organization.create(investee);
    expect(failure(() => org.update({ name: 'Kano Grains Ltd' }, 'r', 'u', now)).field).toBe('reason');
    expect(
      failure(() => org.update({ registrationType: null, registrationNumber: null }, 'r', 'u', now)).field,
    ).toBe('registrationNumber');
  });

  it('clears a verification when a fact it vouched for changes, and only then', () => {
    const org = Organization.create(investee);
    org.verify('CAC search 2026-12-26', 'user-admin', now);
    org.update({ address: '1 Lagos Street' }, 'moved', 'u', now);
    expect(org.toSnapshot().verificationReference).toBe('CAC search 2026-12-26');
    org.pullDomainEvents();
    org.update({ registrationNumber: '7654321' }, 'typo in RC', 'u', now);
    expect(org.toSnapshot()).toMatchObject({
      verifiedAt: null,
      verifiedByUserId: null,
      verificationReference: null,
    });
    expect(org.pullDomainEvents()[0]!.payload).toMatchObject({ verificationCleared: true });
  });

  it('corrects the country, which clears a verification and must still fit the registration', () => {
    const investor = Organization.create({
      ...investee,
      type: 'investor',
      registrationType: undefined,
      registrationNumber: undefined,
    });
    investor.verify('Companies House search', 'admin', now);
    investor.update({ country: 'GB' }, 'Entered as Nigerian by default', 'u', now);
    expect(investor.toSnapshot()).toMatchObject({ country: 'GB', verificationReference: null });
    // A company with a CAC registration is Nigerian.
    expect(failure(() => Organization.create(investee).update({ country: 'GH' }, 'r', 'u', now)).field).toBe(
      'registrationType',
    );
  });
});

describe('Organization contact, verification and status', () => {
  it('lets a member change the contact details, and records each change', () => {
    const org = Organization.create(investee);
    org.pullDomainEvents();
    org.updateContact({ name: 'Amina Bello', phone: '+234 803 000 0000' }, 'user-alpha', now);
    const [event] = org.pullDomainEvents();
    expect(event!.getEventName()).toBe('organization.contact_updated');
    expect(event!.payload).toMatchObject({
      changes: {
        'contact.name': { from: null, to: 'Amina Bello' },
        'contact.phone': { from: null, to: '+234 803 000 0000' },
      },
    });
    expect(failure(() => org.updateContact({ name: 'Amina Bello' }, 'u', now)).field).toBe('contact');
  });

  it('moves active ⇄ suspended, and to archived only when nothing is owed', () => {
    const org = Organization.create(investee);
    org.suspend('KYC lapsed', 'admin', now);
    expect(failure(() => org.suspend('again', 'admin', now)).code).toBe('organization_status_unchanged');
    org.reactivate('KYC renewed', 'admin', now);
    expect(failure(() => org.reactivate('again', 'admin', now)).code).toBe('organization_status_unchanged');
    expect(failure(() => org.archive(true, 'wound up', 'admin', now)).code).toBe(
      'organization_has_outstanding_principal',
    );
    org.archive(false, 'wound up', 'admin', now);
    expect(org.pullDomainEvents().map((e) => e.getEventName())).toEqual([
      'organization.created',
      'organization.suspended',
      'organization.reactivated',
      'organization.archived',
    ]);
  });

  it('keeps an archived organization read-only for good', () => {
    const org = Organization.create(investee);
    org.archive(false, 'wound up', 'admin', now);
    for (const attempt of [
      () => org.update({ address: 'x' }, 'r', 'u', now),
      () => org.updateContact({ name: 'x' }, 'u', now),
      () => org.verify('x', 'u', now),
      () => org.reactivate('r', 'u', now),
    ])
      expect(failure(attempt).code).toBe('organization_archived');
  });

  it("never suspends or archives Prudent's own organization", () => {
    const prudent = Organization.fromPersistence({
      ...Organization.create({
        ...investee,
        type: 'investor',
        registrationType: undefined,
        registrationNumber: undefined,
        country: 'GB',
      }).toSnapshot(),
      type: 'prudent',
    });
    expect(failure(() => prudent.suspend('r', 'u', now)).code).toBe('forbidden');
    expect(failure(() => prudent.archive(false, 'r', 'u', now)).code).toBe('forbidden');
  });
});
