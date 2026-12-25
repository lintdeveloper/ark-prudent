import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { ActorContext } from '@ark-prudent/auth';
import { ObservationQuerySchema } from '@ark-prudent/contracts';
import { ResponseMessage } from '../../../../../infrastructure/response-envelope';
import { parseInput } from '../../../../../infrastructure/validation';
import { RequireRoles } from '../../../../authorization/presentation/http/decorators/require-roles.decorator';
import { CurrentActor } from '../../../../identity/presentation/http/decorators/current-actor.decorator';
import { MarketService } from '../../../market.service';

const EVERYONE = ['prudent_admin', 'prudent_analyst', 'prudent_verifier', 'investor', 'investee'] as const;

/** Commodity and exchange-rate prices, with source, freshness and origin on every value (ADR-028). */
@ApiTags('market prices')
@ApiBearerAuth()
@Controller('v1')
export class MarketController {
  constructor(private readonly market: MarketService) {}

  @Get('market/series')
  @RequireRoles(...EVERYONE)
  @ResponseMessage('Price series retrieved')
  series(@CurrentActor() actor: ActorContext) {
    return this.market.listSeries(actor);
  }

  @Get('market/series/:code/observations')
  @RequireRoles(...EVERYONE)
  @ResponseMessage('Observations retrieved')
  observations(@CurrentActor() actor: ActorContext, @Param('code') code: string, @Query() query: unknown) {
    return this.market.observations(actor, code, parseInput(ObservationQuerySchema, query));
  }

  @Get('market/exposure')
  @RequireRoles(...EVERYONE)
  @ResponseMessage('Price exposure retrieved')
  exposure(@CurrentActor() actor: ActorContext) {
    return this.market.exposure(actor);
  }

  @Get('transactions/:id/market')
  @RequireRoles(...EVERYONE)
  @ResponseMessage('Market view retrieved')
  transaction(
    @CurrentActor() actor: ActorContext,
    @Param('id', new ParseUUIDPipe({ version: undefined })) id: string,
  ) {
    return this.market.transactionMarket(actor, id);
  }
}
