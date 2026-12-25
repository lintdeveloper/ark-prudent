import { Global, Module } from '@nestjs/common';
import { TenancyService } from './application/tenancy.service';

@Global()
@Module({ providers: [TenancyService], exports: [TenancyService] })
export class TenancyModule {}
