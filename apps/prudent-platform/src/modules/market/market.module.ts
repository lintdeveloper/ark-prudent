import { Module } from '@nestjs/common';
import { OrganizationsModule } from '../organizations/organizations.module';
import { ListSeriesHandler } from './application/use-cases/queries/list-series/list-series.handler';
import { ListObservationsHandler } from './application/use-cases/queries/list-observations/list-observations.handler';
import { GetMarketExposureHandler } from './application/use-cases/queries/get-market-exposure/get-market-exposure.handler';
import { GetTransactionMarketHandler } from './application/use-cases/queries/get-transaction-market/get-transaction-market.handler';
import { MarketController } from './presentation/http/controllers/market.controller';

/**
 * Market prices and what they mean for each transaction (ADR-028), one handler per query (ADR-029).
 * Prices are global reference data; a valuation follows the transaction's own visibility.
 */
@Module({
  imports: [OrganizationsModule],
  controllers: [MarketController],
  providers: [
    ListSeriesHandler,
    ListObservationsHandler,
    GetMarketExposureHandler,
    GetTransactionMarketHandler,
  ],
})
export class MarketModule {}
