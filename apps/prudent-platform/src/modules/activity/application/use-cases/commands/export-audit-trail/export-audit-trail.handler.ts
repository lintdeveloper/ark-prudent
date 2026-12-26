import { Inject, Injectable } from '@nestjs/common';
import type { KeyObject } from 'node:crypto';
import {
  AUDIT_EXPORTED_EVENT,
  type AuditExportFile,
  buildAuditExport,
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
 * export is itself audited: its own `audit.exported` record, naming who asked, is appended first in
 * the same transaction and is the file's last record. That append holds the tenant's chain-head
 * lock, so the file is a consistent cut of the trail.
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
    return this.membership.asMember(actor, async (tx, { member, scope }) => {
      requirePrudentAdmin(member);
      const own = await this.audit.record(tx, scope, AUDIT_EXPORTED_EVENT, {
        byUserId: member.userId,
        format: AUDIT_EXPORT_FORMAT,
        version: AUDIT_EXPORT_VERSION,
      });
      return buildAuditExport(tx, scope, {
        own,
        exportedBy: { userId: member.userId },
        publicKeys: this.sealKeys,
      });
    });
  }
}
