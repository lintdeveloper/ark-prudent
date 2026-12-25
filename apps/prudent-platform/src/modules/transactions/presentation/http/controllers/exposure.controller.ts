import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { ActorContext } from '@ark-prudent/auth';
import { ResponseMessage } from '../../../../../infrastructure/response-envelope';
import { RequireRoles } from '../../../../authorization/presentation/http/decorators/require-roles.decorator';
import { CurrentActor } from '../../../../identity/presentation/http/decorators/current-actor.decorator';
import { GetPortfolioExposureQuery } from '../../../application/use-cases/queries/get-portfolio-exposure/get-portfolio-exposure.query';
import { GetPortfolioExposureHandler } from '../../../application/use-cases/queries/get-portfolio-exposure/get-portfolio-exposure.handler';
import { GetBookExposureQuery } from '../../../application/use-cases/queries/get-book-exposure/get-book-exposure.query';
import { GetBookExposureHandler } from '../../../application/use-cases/queries/get-book-exposure/get-book-exposure.handler';

/** Exposure read models: an investor's or investee's portfolio, and Prudent's whole book. */
@ApiTags('exposure')
@ApiBearerAuth()
@Controller('v1')
export class ExposureController {
  constructor(
    private readonly portfolioExposure: GetPortfolioExposureHandler,
    private readonly bookExposure: GetBookExposureHandler,
  ) {}

  @Get('portfolio/exposure')
  @RequireRoles('investor', 'investee')
  @ResponseMessage('Portfolio exposure retrieved')
  portfolio(@CurrentActor() actor: ActorContext) {
    return this.portfolioExposure.execute(new GetPortfolioExposureQuery(actor));
  }

  @Get('book/exposure')
  @RequireRoles('prudent_admin', 'prudent_analyst', 'prudent_verifier')
  @ResponseMessage('Book exposure retrieved')
  book(@CurrentActor() actor: ActorContext) {
    return this.bookExposure.execute(new GetBookExposureQuery(actor));
  }
}
