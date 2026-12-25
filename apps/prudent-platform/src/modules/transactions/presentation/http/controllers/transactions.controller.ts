import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { ActorContext } from '@ark-prudent/auth';
import {
  CreateTransactionRequestSchema,
  IDEMPOTENT_REPLAYED_HEADER,
  PageQuerySchema,
  RecordRepaymentRequestSchema,
} from '@ark-prudent/contracts';
import type { Response } from 'express';
import { ResponseMessage, paginate } from '../../../../../infrastructure/response-envelope';
import { parseInput } from '../../../../../infrastructure/validation';
import { RequireRoles } from '../../../../authorization/presentation/http/decorators/require-roles.decorator';
import { CurrentActor } from '../../../../identity/presentation/http/decorators/current-actor.decorator';
import { ExposureService } from '../../../exposure.service';
import { RepaymentsService } from '../../../repayments.service';
import { TransactionsService } from '../../../transactions.service';

const uuid = new ParseUUIDPipe({ version: undefined });

/**
 * Every route reads through the caller's resolved membership: one list endpoint serves Prudent
 * (the whole book), an investor (its granted transactions) and an investee (its own), and no route
 * accepts an organization id to scope by.
 */
@ApiTags('transactions')
@ApiBearerAuth()
@Controller('v1/transactions')
export class TransactionsController {
  constructor(
    private readonly transactions: TransactionsService,
    private readonly repayments: RepaymentsService,
  ) {}

  @Get()
  @RequireRoles('prudent_admin', 'prudent_analyst', 'prudent_verifier', 'investor', 'investee')
  @ResponseMessage('Transactions retrieved')
  async list(@CurrentActor() actor: ActorContext, @Query() query: unknown) {
    const paging = parseInput(PageQuerySchema.strict(), query);
    return paginate(await this.transactions.list(actor), (t) => t.id, paging);
  }

  @Post()
  @RequireRoles('prudent_admin', 'prudent_analyst')
  @ResponseMessage('Transaction created')
  create(@CurrentActor() actor: ActorContext, @Body() body: unknown) {
    return this.transactions.create(actor, parseInput(CreateTransactionRequestSchema, body));
  }

  @Get(':id')
  @RequireRoles('prudent_admin', 'prudent_analyst', 'prudent_verifier', 'investor', 'investee')
  @ResponseMessage('Transaction retrieved')
  get(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string) {
    return this.transactions.get(actor, id);
  }

  @Get(':id/access-grants')
  @RequireRoles('prudent_admin', 'prudent_analyst', 'prudent_verifier', 'investor', 'investee')
  @ResponseMessage('Access grants retrieved')
  async accessGrants(
    @CurrentActor() actor: ActorContext,
    @Param('id', uuid) id: string,
    @Query() query: unknown,
  ) {
    const paging = parseInput(PageQuerySchema.strict(), query);
    return paginate(await this.transactions.accessGrants(actor, id), (g) => g.id, paging);
  }

  @Get(':id/repayments')
  @RequireRoles('prudent_admin', 'prudent_analyst', 'prudent_verifier', 'investor', 'investee')
  @ResponseMessage('Repayments retrieved')
  async listRepayments(
    @CurrentActor() actor: ActorContext,
    @Param('id', uuid) id: string,
    @Query() query: unknown,
  ) {
    const paging = parseInput(PageQuerySchema.strict(), query);
    return paginate(await this.repayments.list(actor, id), (r) => r.id, paging);
  }

  /**
   * 201 when recorded. Re-sending the same reference with the same amount and date answers 200 with
   * the ORIGINAL entry and `Idempotent-Replayed: true`, and records nothing.
   */
  @Post(':id/repayments')
  @HttpCode(201)
  @RequireRoles('prudent_admin', 'prudent_analyst')
  @ResponseMessage('Repayment recorded')
  async recordRepayment(
    @CurrentActor() actor: ActorContext,
    @Param('id', uuid) id: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.repayments.record(actor, id, parseInput(RecordRepaymentRequestSchema, body));
    if (result.replayed) {
      res.status(200);
      res.setHeader(IDEMPOTENT_REPLAYED_HEADER, 'true');
    }
    return result.recorded;
  }
}

@ApiTags('exposure')
@ApiBearerAuth()
@Controller('v1')
export class ExposureController {
  constructor(private readonly exposure: ExposureService) {}

  @Get('portfolio/exposure')
  @RequireRoles('investor', 'investee')
  @ResponseMessage('Portfolio exposure retrieved')
  portfolio(@CurrentActor() actor: ActorContext) {
    return this.exposure.portfolio(actor);
  }

  @Get('book/exposure')
  @RequireRoles('prudent_admin', 'prudent_analyst', 'prudent_verifier')
  @ResponseMessage('Book exposure retrieved')
  book(@CurrentActor() actor: ActorContext) {
    return this.exposure.book(actor);
  }
}
