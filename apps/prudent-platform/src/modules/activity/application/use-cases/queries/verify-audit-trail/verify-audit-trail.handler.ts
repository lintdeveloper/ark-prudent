import { Injectable } from '@nestjs/common';
import type { AuditVerification } from '@ark-prudent/contracts';
import { readAuditTrail, verifyAuditTrail } from '@ark-prudent/database';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { requirePrudentAdmin } from '../../../../../organizations/domain/membership';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { VerifyAuditTrailQuery } from './verify-audit-trail.query';

/**
 * Recompute the tenant's hash chain from the stored records and report whether it is intact, or the
 * first record that does not follow from its predecessor.
 */
@Injectable()
export class VerifyAuditTrailHandler implements IUseCase<VerifyAuditTrailQuery, AuditVerification> {
  constructor(private readonly membership: MembershipService) {}

  execute({ actor }: VerifyAuditTrailQuery): Promise<AuditVerification> {
    return this.membership.asMember(actor, async (tx, { member, scope }) => {
      requirePrudentAdmin(member);
      const result = verifyAuditTrail(await readAuditTrail(tx, scope));
      return result.ok
        ? { intact: true, length: result.length }
        : { intact: false, brokenAt: result.seq.toString(), reason: result.reason };
    });
  }
}
