import { Inject, Injectable } from '@nestjs/common';
import type { KeyObject } from 'node:crypto';
import type { AuditVerification } from '@ark-prudent/contracts';
import {
  parseAuditSealPublicKeys,
  readAuditSeals,
  readAuditTrail,
  verifyAuditSeals,
  verifyAuditTrail,
} from '@ark-prudent/database';
import { PLATFORM_CONFIG, type PlatformConfig } from '../../../../../../config/config';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { requirePrudentAdmin } from '../../../../../organizations/domain/membership';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { VerifyAuditTrailQuery } from './verify-audit-trail.query';

/**
 * Recompute the tenant's hash chain from the stored records, then check every seal against it
 * (ADR-010, ADR-039). The chain alone shows the records agree with each other; a seal shows the
 * sealed records are the ones written, since rewriting them would need the worker's private key.
 * Reports the first record that fails either check.
 */
@Injectable()
export class VerifyAuditTrailHandler implements IUseCase<VerifyAuditTrailQuery, AuditVerification> {
  private readonly sealKeys: Map<string, KeyObject>;

  constructor(
    private readonly membership: MembershipService,
    @Inject(PLATFORM_CONFIG) config: PlatformConfig,
  ) {
    this.sealKeys = parseAuditSealPublicKeys(config.AUDIT_SEAL_PUBLIC_KEYS);
  }

  execute({ actor }: VerifyAuditTrailQuery): Promise<AuditVerification> {
    return this.membership.asMember(actor, async (tx, { member, scope }) => {
      requirePrudentAdmin(member);
      // Seals FIRST. The two reads are separate snapshots (READ COMMITTED): read the other way
      // round, a seal over an entry appended between them points past the records just read and
      // an untouched trail reports "a sealed record is missing". Every seal read first covers an
      // entry that already existed, and entries are never removed, so the records read next hold it.
      const seals = await readAuditSeals(tx, scope);
      const records = await readAuditTrail(tx, scope);
      const chain = verifyAuditTrail(records);
      if (!chain.ok) return { intact: false, brokenAt: chain.seq.toString(), reason: chain.reason };
      if (this.sealKeys.size === 0)
        return {
          intact: true,
          length: chain.length,
          sealing: {
            configured: false,
            seals: seals.length,
            sealedThrough: null,
            sealedAt: null,
            unsealed: chain.length,
          },
        };
      const sealed = verifyAuditSeals(records, seals, this.sealKeys);
      if (!sealed.ok) return { intact: false, brokenAt: sealed.seq.toString(), reason: sealed.reason };
      return {
        intact: true,
        length: chain.length,
        sealing: {
          configured: true,
          seals: sealed.seals,
          sealedThrough: sealed.sealedThrough?.toString() ?? null,
          sealedAt: sealed.sealedAt?.toISOString() ?? null,
          unsealed: chain.length - Number(sealed.sealedThrough ?? 0n),
        },
      };
    });
  }
}
