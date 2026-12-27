import { Inject, Injectable } from '@nestjs/common';
import type { KeyObject } from 'node:crypto';
import {
  AUDIT_EXPORTED_EVENT,
  type AuditExportFile,
  exportAuditTrail,
  parseAuditSealPublicKeys,
} from '@ark-prudent/database';
import { AUDIT_EXPORT_FORMAT, AUDIT_EXPORT_VERSION } from '@ark-prudent/contracts';
import { PLATFORM_CONFIG, type PlatformConfig } from '../../../../../../config/config';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { AuditTrailService } from '../../../../../audit/application/audit-trail.service';
import { requirePrudentAdmin } from '../../../../../organizations/domain/membership';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { ExportAuditTrailCommand } from './export-audit-trail.command';

/**
 * The tenant's audit trail and seals as one file an auditor can verify offline (ADR-042). The
 * export is itself audited: its own `audit.exported` record, naming who asked, is appended and
 * COMMITTED first, in a short transaction of its own, and is the file's last record. The trail is
 * then read a page at a time, each page in its own short transaction scoped as the caller (RLS),
 * up to that record's seq: append-only, so the range is fixed, and the tenant's chain-head lock is
 * never held while the file is assembled.
 */
@Injectable()
export class ExportAuditTrailHandler implements IUseCase<ExportAuditTrailCommand, AuditExportFile> {
  private readonly sealKeys: Map<string, KeyObject>;

  constructor(
    private readonly membership: MembershipService,
    private readonly audit: AuditTrailService,
    @Inject(PLATFORM_CONFIG) config: PlatformConfig,
  ) {
    this.sealKeys = parseAuditSealPublicKeys(config.AUDIT_SEAL_PUBLIC_KEYS);
  }

  execute({ actor }: ExportAuditTrailCommand): Promise<AuditExportFile> {
    /** The caller, as resolved by the transaction the current step runs in. */
    let userId = '';
    return exportAuditTrail(
      // Each call is its own short transaction, and each re-checks that the caller is an administrator.
      (fn) =>
        this.membership.asMember(actor, (tx, { member, scope }) => {
          requirePrudentAdmin(member);
          userId = member.userId;
          return fn(tx, scope);
        }),
      {
        appendOwn: async (tx, scope) => ({
          own: await this.audit.record(tx, scope, AUDIT_EXPORTED_EVENT, {
            byUserId: userId,
            format: AUDIT_EXPORT_FORMAT,
            version: AUDIT_EXPORT_VERSION,
          }),
          exportedBy: { userId },
        }),
        publicKeys: this.sealKeys,
      },
    );
  }
}
