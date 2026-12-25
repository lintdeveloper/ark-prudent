import type { Tx } from '@ark-prudent/database';
import type { Organization } from '../model';
import type { OrganizationId } from '../value-objects';

export const ORGANIZATION_REPOSITORY = Symbol('ORGANIZATION_REPOSITORY');

/** What a write ran into: the same CAC registration, or the same legal name, already recorded. */
export type OrganizationWriteResult = 'ok' | 'registration_taken' | 'name_taken';
export type SimilarOrganization = { id: string; name: string; similarity: number };

export interface IOrganizationRepository {
  /** Under a row lock. `null` if it does not exist or the caller may not change it (RLS). */
  findByIdForUpdate(id: OrganizationId, tx: Tx): Promise<Organization | null>;
  createInTransaction(org: Organization, tx: Tx): Promise<OrganizationWriteResult>;
  saveInTransaction(org: Organization, tx: Tx): Promise<OrganizationWriteResult>;
  /** Whether any transaction it is party to still has principal outstanding. */
  owesPrincipal(id: OrganizationId, tx: Tx): Promise<boolean>;
  /** Organizations whose names, without legal suffixes, are close to `name` (trigram similarity). */
  findSimilarNames(name: string, tx: Tx): Promise<SimilarOrganization[]>;
}
