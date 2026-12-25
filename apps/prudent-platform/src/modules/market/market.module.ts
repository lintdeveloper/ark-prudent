import { Module } from '@nestjs/common';
import { OrganizationsModule } from '../organizations/organizations.module';
import { MarketController } from './presentation/http/controllers/market.controller';
import { MarketService } from './market.service';

@Module({ imports: [OrganizationsModule], controllers: [MarketController], providers: [MarketService] })
export class MarketModule {}
