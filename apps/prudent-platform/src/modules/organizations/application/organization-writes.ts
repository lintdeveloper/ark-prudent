import type { OrganizationProfile } from '@ark-prudent/contracts';
import type { Tx } from '@ark-prudent/database';
import { ApiException } from '../../../infrastructure/api-exception';
import type { Member } from '../domain/membership';
import type { OrganizationWriteResult } from '../domain/repositories';
import { readOrganizations } from '../infrastructure/persistence/organization-read';
import { organizationNotFound } from './organization-access';

/** Turn a unique-key clash into the error the caller can act on. */
export function requireWritten(result: OrganizationWriteResult): void {
  if (result === 'registration_taken')
    throw new ApiException('registration_taken', {
      fields: [
        {
          field: 'registrationNumber',
          code: 'invalid_value',
          message: 'Already recorded for another organization.',
        },
      ],
    });
  if (result === 'name_taken')
    throw new ApiException('validation_failed', {
      message: '1 field needs attention.',
      fields: [
        { field: 'name', code: 'invalid_value', message: 'An organization with this name already exists.' },
      ],
    });
}

export async function organizationProfile(tx: Tx, member: Member, id: string): Promise<OrganizationProfile> {
  const [org] = await readOrganizations(tx, member, { id });
  if (!org) throw organizationNotFound();
  return org;
}
