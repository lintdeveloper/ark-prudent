import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { ActorContext } from '@ark-prudent/auth';
import { CreateTransactionRequestSchema, RecordRepaymentRequestSchema } from '@ark-prudent/contracts';
import type { Response } from 'express';
import { parseBody } from '../../infrastructure/validation';
import { RequireRoles } from '../authorization/require-roles.decorator';
import { CurrentActor } from '../identity/current-actor.decorator';
import { ExposureService } from './exposure.service';
import { RepaymentsService } from './repayments.service';
import { TransactionsService } from './transactions.service';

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
  list(@CurrentActor() actor: ActorContext) {
    return this.transactions.list(actor);
  }

  @Post()
  @RequireRoles('prudent_admin', 'prudent_analyst')
  create(@CurrentActor() actor: ActorContext, @Body() body: unknown) {
    return this.transactions.create(
      actor,
      parseBody(CreateTransactionRequestSchema, body, 'Invalid transaction'),
    );
  }

  @Get(':id')
  @RequireRoles('prudent_admin', 'prudent_analyst', 'prudent_verifier', 'investor', 'investee')
  get(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string) {
    return this.transactions.get(actor, id);
  }

  @Get(':id/access-grants')
  @RequireRoles('prudent_admin', 'prudent_analyst', 'prudent_verifier', 'investor', 'investee')
  accessGrants(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string) {
    return this.transactions.accessGrants(actor, id);
  }

  @Get(':id/repayments')
  @RequireRoles('prudent_admin', 'prudent_analyst', 'prudent_verifier', 'investor', 'investee')
  listRepayments(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string) {
    return this.repayments.list(actor, id);
  }

  /** 201 when recorded; 200 when the same reference was already recorded with the same data. */
  @Post(':id/repayments')
  @HttpCode(201)
  @RequireRoles('prudent_admin', 'prudent_analyst')
  async recordRepayment(
    @CurrentActor() actor: ActorContext,
    @Param('id', uuid) id: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.repayments.record(
      actor,
      id,
      parseBody(RecordRepaymentRequestSchema, body, 'Invalid repayment'),
    );
    if (result.replayed) res.status(200);
    return result;
  }
}

@ApiTags('exposure')
@ApiBearerAuth()
@Controller('v1')
export class ExposureController {
  constructor(private readonly exposure: ExposureService) {}

  @Get('portfolio/exposure')
  @RequireRoles('investor', 'investee')
  portfolio(@CurrentActor() actor: ActorContext) {
    return this.exposure.portfolio(actor);
  }

  @Get('book/exposure')
  @RequireRoles('prudent_admin', 'prudent_analyst', 'prudent_verifier')
  book(@CurrentActor() actor: ActorContext) {
    return this.exposure.book(actor);
  }
}
