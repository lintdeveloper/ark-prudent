import { Module } from '@nestjs/common';
import { PLATFORM_CONFIG, type PlatformConfig } from '../../config/config';
import { AlertsModule } from '../alerts/alerts.module';
import { AuditTrailModule } from '../audit/audit-trail.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { MONITORING_REPORT_REPOSITORY } from './domain/repositories';
import { EVIDENCE_STORAGE } from './application/ports/evidence-storage.port';
import { LocalDiskEvidenceStorage } from './infrastructure/storage/local-disk-evidence-storage';
import { S3EvidenceStorage } from './infrastructure/storage/s3-evidence-storage';
import { PrismaMonitoringReportRepository } from './infrastructure/persistence/prisma-monitoring-report.repository';
import { MonitoringController } from './presentation/http/controllers/monitoring.controller';
import { DraftReportHandler } from './application/use-cases/commands/draft-report/draft-report.handler';
import { UpdateReportHandler } from './application/use-cases/commands/update-report/update-report.handler';
import { SubmitReportHandler } from './application/use-cases/commands/submit-report/submit-report.handler';
import { ReturnReportHandler } from './application/use-cases/commands/return-report/return-report.handler';
import { PublishReportHandler } from './application/use-cases/commands/publish-report/publish-report.handler';
import { AttachEvidenceHandler } from './application/use-cases/commands/attach-evidence/attach-evidence.handler';
import { ListReportsHandler } from './application/use-cases/queries/list-reports/list-reports.handler';
import { ListBookReportsHandler } from './application/use-cases/queries/list-book-reports/list-book-reports.handler';
import { GetReportHandler } from './application/use-cases/queries/get-report/get-report.handler';
import { GetEvidenceContentHandler } from './application/use-cases/queries/get-evidence-content/get-evidence-content.handler';

/** Monitoring reports (ADR-026), one handler per use case (ADR-029). */
@Module({
  imports: [OrganizationsModule, AuditTrailModule, AlertsModule],
  controllers: [MonitoringController],
  providers: [
    DraftReportHandler,
    UpdateReportHandler,
    SubmitReportHandler,
    ReturnReportHandler,
    PublishReportHandler,
    AttachEvidenceHandler,
    ListReportsHandler,
    ListBookReportsHandler,
    GetReportHandler,
    GetEvidenceContentHandler,
    { provide: MONITORING_REPORT_REPOSITORY, useClass: PrismaMonitoringReportRepository },
    {
      provide: EVIDENCE_STORAGE,
      useFactory: (config: PlatformConfig) =>
        config.EVIDENCE_STORAGE === 's3'
          ? new S3EvidenceStorage({
              endpoint: config.S3_ENDPOINT!,
              region: config.S3_REGION,
              bucket: config.S3_BUCKET!,
              accessKeyId: config.S3_ACCESS_KEY_ID!,
              secretAccessKey: config.S3_SECRET_ACCESS_KEY!,
              forcePathStyle: config.S3_FORCE_PATH_STYLE,
            })
          : new LocalDiskEvidenceStorage(config.EVIDENCE_DIR),
      inject: [PLATFORM_CONFIG],
    },
  ],
})
export class MonitoringModule {}
