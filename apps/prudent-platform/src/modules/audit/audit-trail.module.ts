import { Module } from '@nestjs/common';
import { AuditTrailService } from './application/audit-trail.service';

@Module({ providers: [AuditTrailService], exports: [AuditTrailService] })
export class AuditTrailModule {}
