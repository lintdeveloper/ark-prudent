import { Inject, Injectable } from '@nestjs/common';
import { EVIDENCE_MAX_BYTES, type MonitoringReport as ReportView } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { ApiException } from '../../../../../../infrastructure/api-exception';
import { AuditTrailService } from '../../../../../audit/application/audit-trail.service';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { requirePrudentOperator } from '../../../../../organizations/domain/membership';
import { cleanFileName, sniffContentType } from '../../../../domain/model/content-type';
import {
  type IMonitoringReportRepository,
  MONITORING_REPORT_REPOSITORY,
} from '../../../../domain/repositories';
import { EVIDENCE_STORAGE, type EvidenceStorage } from '../../../ports/evidence-storage.port';
import { loadReportForUpdate, reportView } from '../../../report-access';
import { AttachEvidenceCommand } from './attach-evidence.command';

/**
 * Attach a file to a draft. Its type is read from its bytes, never from the client's claim, and it
 * is stored by SHA-256 before the row is written. If the transaction then rolls back, the stored
 * bytes are unreferenced but harmless: the same upload later finds them already in place.
 */
@Injectable()
export class AttachEvidenceHandler implements IUseCase<AttachEvidenceCommand, ReportView> {
  constructor(
    private readonly membership: MembershipService,
    private readonly audit: AuditTrailService,
    @Inject(MONITORING_REPORT_REPOSITORY) private readonly reports: IMonitoringReportRepository,
    @Inject(EVIDENCE_STORAGE) private readonly storage: EvidenceStorage,
  ) {}

  execute({ actor, reportId, file, fields }: AttachEvidenceCommand): Promise<ReportView> {
    if (!file || file.size === 0)
      throw new ApiException('validation_failed', {
        message: '1 field needs attention.',
        fields: [{ field: 'file', code: 'required', message: 'Attach a file.' }],
      });
    if (file.size > EVIDENCE_MAX_BYTES) throw new ApiException('payload_too_large');
    const contentType = sniffContentType(file.buffer);
    if (!contentType) throw new ApiException('unsupported_media_type');
    return this.membership.asMember(actor, async (tx, { member, scope }) => {
      requirePrudentOperator(member);
      const report = await loadReportForUpdate(this.reports, tx, reportId);
      const now = new Date(); // the change's time, taken before the bytes are stored
      report.assertAcceptsEvidence(); // before the bytes are stored, not after
      const sha256 = await this.storage.put(scope.tenantId, file.buffer);
      report.attachEvidence(
        {
          kind: fields.kind,
          fileName: cleanFileName(file.originalname),
          contentType,
          size: file.size,
          sha256,
          capturedAt: fields.capturedAt ? new Date(fields.capturedAt) : null,
          capturedAtSource: fields.capturedAtSource ?? null,
          latitude: fields.latitude ?? null,
          longitude: fields.longitude ?? null,
          locationSource: fields.locationSource ?? null,
        },
        member.userId,
        now,
      );
      await this.reports.saveInTransaction(report, tx);
      await this.audit.recordEvents(tx, scope, report);
      return reportView(tx, member, reportId);
    });
  }
}
