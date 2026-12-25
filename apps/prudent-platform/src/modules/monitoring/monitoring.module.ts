import { Module } from '@nestjs/common';
import { PLATFORM_CONFIG, type PlatformConfig } from '../../config/config';
import { AlertsModule } from '../alerts/alerts.module';
import { AuditTrailModule } from '../audit/audit-trail.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { MONITORING_REPORT_REPOSITORY } from './domain/repositories';
import { EVIDENCE_STORAGE } from './application/ports/evidence-storage.port';
import { LocalDiskEvidenceStorage } from './infrastructure/storage/local-disk-evidence-storage';
import { PrismaMonitoringReportRepository } from './infrastructure/persistence/prisma-monitoring-report.repository';
import { MonitoringController } from './presentation/http/controllers/monitoring.controller';
import { MonitoringService } from './monitoring.service';

@Module({
  imports: [OrganizationsModule, AuditTrailModule, AlertsModule],
  controllers: [MonitoringController],
  providers: [
    MonitoringService,
    { provide: MONITORING_REPORT_REPOSITORY, useClass: PrismaMonitoringReportRepository },
    {
      provide: EVIDENCE_STORAGE,
      useFactory: (config: PlatformConfig) => new LocalDiskEvidenceStorage(config.EVIDENCE_DIR),
      inject: [PLATFORM_CONFIG],
    },
  ],
})
export class MonitoringModule {}
