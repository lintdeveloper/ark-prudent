import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { ActorContext } from '@ark-prudent/auth';
import { ObservationQuerySchema } from '@ark-prudent/contracts';
import { ResponseMessage } from '../../../../../infrastructure/response-envelope';
import { parseInput } from '../../../../../infrastructure/validation';
import { RequireRoles } from '../../../../authorization/presentation/http/decorators/require-roles.decorator';
import { CurrentActor } from '../../../../identity/presentation/http/decorators/current-actor.decorator';
import { ListSeriesQuery } from '../../../application/use-cases/queries/list-series/list-series.query';
import { ListSeriesHandler } from '../../../application/use-cases/queries/list-series/list-series.handler';
import { ListObservationsQuery } from '../../../application/use-cases/queries/list-observations/list-observations.query';
import { ListObservationsHandler } from '../../../application/use-cases/queries/list-observations/list-observations.handler';
import { GetMarketExposureQuery } from '../../../application/use-cases/queries/get-market-exposure/get-market-exposure.query';
import { GetMarketExposureHandler } from '../../../application/use-cases/queries/get-market-exposure/get-market-exposure.handler';
import { GetTransactionMarketQuery } from '../../../application/use-cases/queries/get-transaction-market/get-transaction-market.query';
import { GetTransactionMarketHandler } from '../../../application/use-cases/queries/get-transaction-market/get-transaction-market.handler';

const EVERYONE = ['prudent_admin', 'prudent_analyst', 'prudent_verifier', 'investor', 'investee'] as const;

/** Commodity and exchange-rate prices, with source, freshness and origin on every value (ADR-028). */
@ApiTags('market prices')
@ApiBearerAuth()
@Controller('v1')
export class MarketController {
  constructor(
    private readonly listSeries: ListSeriesHandler,
    private readonly listObservations: ListObservationsHandler,
    private readonly marketExposure: GetMarketExposureHandler,
    private readonly transactionMarket: GetTransactionMarketHandler,
  ) {}

  @Get('market/series')
  @RequireRoles(...EVERYONE)
  @ResponseMessage('Price series retrieved')
  series(@CurrentActor() actor: ActorContext) {
    return this.listSeries.execute(new ListSeriesQuery(actor));
  }

  @Get('market/series/:code/observations')
  @RequireRoles(...EVERYONE)
  @ResponseMessage('Observations retrieved')
  observations(@CurrentActor() actor: ActorContext, @Param('code') code: string, @Query() query: unknown) {
    return this.listObservations.execute(
      new ListObservationsQuery(actor, code, parseInput(ObservationQuerySchema, query)),
    );
  }

  @Get('market/exposure')
  @RequireRoles(...EVERYONE)
  @ResponseMessage('Price exposure retrieved')
  exposure(@CurrentActor() actor: ActorContext) {
    return this.marketExposure.execute(new GetMarketExposureQuery(actor));
  }

  @Get('transactions/:id/market')
  @RequireRoles(...EVERYONE)
  @ResponseMessage('Market view retrieved')
  transaction(
    @CurrentActor() actor: ActorContext,
    @Param('id', new ParseUUIDPipe({ version: undefined })) id: string,
  ) {
    return this.transactionMarket.execute(new GetTransactionMarketQuery(actor, id));
  }
}
