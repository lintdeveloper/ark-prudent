import { Inject, Injectable } from '@nestjs/common';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { ApiException } from '../../../../../../infrastructure/api-exception';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { visibleReports } from '../../../../infrastructure/persistence/report-read';
import { EVIDENCE_STORAGE, type EvidenceStorage } from '../../../ports/evidence-storage.port';
import { type EvidenceContent, GetEvidenceContentQuery } from './get-evidence-content.query';

/** The bytes of one evidence file, if the caller may see its report. */
@Injectable()
export class GetEvidenceContentHandler implements IUseCase<GetEvidenceContentQuery, EvidenceContent> {
  constructor(
    private readonly membership: MembershipService,
    @Inject(EVIDENCE_STORAGE) private readonly storage: EvidenceStorage,
  ) {}

  execute({ actor, reportId, evidenceId }: GetEvidenceContentQuery): Promise<EvidenceContent> {
    return this.membership.asMember(actor, async (tx, { member, scope }) => {
      const [row] = await tx.$queryRaw<{ sha256: string; contentType: string; fileName: string }[]>`
        SELECT e.sha256, e.content_type AS "contentType", e.file_name AS "fileName"
          FROM monitoring_evidence e
          JOIN monitoring_reports r ON r.id = e.report_id
          JOIN transactions t ON t.id = r.transaction_id
         WHERE e.id = ${evidenceId}::uuid AND r.id = ${reportId}::uuid AND ${visibleReports(member)}`;
      if (!row) throw new ApiException('not_found', { message: 'Evidence not found.' });
      return { bytes: await this.storage.get(scope.tenantId, row.sha256), ...row };
    });
  }
}
