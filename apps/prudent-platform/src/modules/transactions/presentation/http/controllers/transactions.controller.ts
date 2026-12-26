import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Idempotent } from '../../../../../infrastructure/idempotency.interceptor';
import type { ActorContext } from '@ark-prudent/auth';
import {
  CreateTransactionRequestSchema,
  IDEMPOTENT_REPLAYED_HEADER,
  PageQuerySchema,
  RecordRepaymentRequestSchema,
  ReverseRepaymentRequestSchema,
  AmendTransactionRequestSchema,
  CloseTransactionRequestSchema,
} from '@ark-prudent/contracts';
import type { Response } from 'express';
import { ResponseMessage, paginate } from '../../../../../infrastructure/response-envelope';
import { parseInput } from '../../../../../infrastructure/validation';
import { RequireRoles } from '../../../../authorization/presentation/http/decorators/require-roles.decorator';
import { CurrentActor } from '../../../../identity/presentation/http/decorators/current-actor.decorator';

import { OpenTransactionCommand } from '../../../application/use-cases/commands/open-transaction/open-transaction.command';
import { OpenTransactionHandler } from '../../../application/use-cases/commands/open-transaction/open-transaction.handler';
import { RecordRepaymentCommand } from '../../../application/use-cases/commands/record-repayment/record-repayment.command';
import { RecordRepaymentHandler } from '../../../application/use-cases/commands/record-repayment/record-repayment.handler';
import { ReverseRepaymentCommand } from '../../../application/use-cases/commands/reverse-repayment/reverse-repayment.command';
import { ReverseRepaymentHandler } from '../../../application/use-cases/commands/reverse-repayment/reverse-repayment.handler';
import { ListTransactionsQuery } from '../../../application/use-cases/queries/list-transactions/list-transactions.query';
import { ListTransactionsHandler } from '../../../application/use-cases/queries/list-transactions/list-transactions.handler';
import { CloseTransactionCommand } from '../../../application/use-cases/commands/close-transaction/close-transaction.command';
import { CloseTransactionHandler } from '../../../application/use-cases/commands/close-transaction/close-transaction.handler';
import { AmendTransactionCommand } from '../../../application/use-cases/commands/amend-transaction/amend-transaction.command';
import { AmendTransactionHandler } from '../../../application/use-cases/commands/amend-transaction/amend-transaction.handler';
import { ListAmendmentsQuery } from '../../../application/use-cases/queries/list-amendments/list-amendments.query';
import { ListAmendmentsHandler } from '../../../application/use-cases/queries/list-amendments/list-amendments.handler';
import { GetTransactionQuery } from '../../../application/use-cases/queries/get-transaction/get-transaction.query';
import { GetTransactionHandler } from '../../../application/use-cases/queries/get-transaction/get-transaction.handler';
import { ListAccessGrantsQuery } from '../../../application/use-cases/queries/list-access-grants/list-access-grants.query';
import { ListAccessGrantsHandler } from '../../../application/use-cases/queries/list-access-grants/list-access-grants.handler';
import { ListRepaymentsQuery } from '../../../application/use-cases/queries/list-repayments/list-repayments.query';
import { ListRepaymentsHandler } from '../../../application/use-cases/queries/list-repayments/list-repayments.handler';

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
    private readonly amendTransaction: AmendTransactionHandler,
    private readonly closeTransaction: CloseTransactionHandler,
    private readonly listAmendments: ListAmendmentsHandler,
    private readonly listTransactions: ListTransactionsHandler,
    private readonly openTransaction: OpenTransactionHandler,
    private readonly getTransaction: GetTransactionHandler,
    private readonly listAccessGrants: ListAccessGrantsHandler,
    private readonly listRepaymentsHandler: ListRepaymentsHandler,
    private readonly recordRepaymentHandler: RecordRepaymentHandler,
    private readonly reverseRepaymentHandler: ReverseRepaymentHandler,
  ) {}

  @Get()
  @RequireRoles('prudent_admin', 'prudent_analyst', 'prudent_verifier', 'investor', 'investee')
  @ResponseMessage('Transactions retrieved')
  async list(@CurrentActor() actor: ActorContext, @Query() query: unknown) {
    return this.listTransactions.execute(
      new ListTransactionsQuery(actor, parseInput(PageQuerySchema.strict(), query)),
    );
  }

  @Post()
  @Idempotent()
  @RequireRoles('prudent_admin', 'prudent_analyst')
  @ResponseMessage('Transaction created')
  create(@CurrentActor() actor: ActorContext, @Body() body: unknown) {
    return this.openTransaction.execute(
      new OpenTransactionCommand(actor, parseInput(CreateTransactionRequestSchema, body)),
    );
  }

  @Get(':id')
  @RequireRoles('prudent_admin', 'prudent_analyst', 'prudent_verifier', 'investor', 'investee')
  @ResponseMessage('Transaction retrieved')
  get(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string) {
    return this.getTransaction.execute(new GetTransactionQuery(actor, id));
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
    return paginate(
      await this.listAccessGrants.execute(new ListAccessGrantsQuery(actor, id)),
      (g) => g.id,
      paging,
    );
  }

  @Get(':id/amendments')
  @RequireRoles('prudent_admin', 'prudent_analyst', 'prudent_verifier', 'investor', 'investee')
  @ResponseMessage('Amendments retrieved')
  async amendments(
    @CurrentActor() actor: ActorContext,
    @Param('id', uuid) id: string,
    @Query() query: unknown,
  ) {
    const paging = parseInput(PageQuerySchema.strict(), query);
    return paginate(
      await this.listAmendments.execute(new ListAmendmentsQuery(actor, id)),
      (a) => a.id,
      paging,
    );
  }

  /** Correct a data-entry error (with a reason) or record an agreed amendment (with its reference). */
  /**
   * Close a fully repaid transaction with nothing left open on it (ADR-033). Ends the investor's
   * access grant with it; that investor keeps read-only sight of the closed record.
   */
  @Post(':id/close')
  @Idempotent()
  @HttpCode(200)
  @RequireRoles('prudent_admin')
  @ResponseMessage('Transaction closed')
  close(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string, @Body() body: unknown) {
    return this.closeTransaction.execute(
      new CloseTransactionCommand(actor, id, parseInput(CloseTransactionRequestSchema, body)),
    );
  }

  @Post(':id/amendments')
  @Idempotent()
  @HttpCode(201)
  @RequireRoles('prudent_admin', 'prudent_analyst')
  @ResponseMessage('Transaction amended')
  amend(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string, @Body() body: unknown) {
    return this.amendTransaction.execute(
      new AmendTransactionCommand(actor, id, parseInput(AmendTransactionRequestSchema, body)),
    );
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
    return paginate(
      await this.listRepaymentsHandler.execute(new ListRepaymentsQuery(actor, id)),
      (r) => r.id,
      paging,
    );
  }

  /**
   * 201 when recorded. Re-sending the same reference with the same amount and date answers 200 with
   * the ORIGINAL entry and `Idempotent-Replayed: true`, and records nothing.
   */
  @Post(':id/repayments')
  @Idempotent()
  @HttpCode(201)
  @RequireRoles('prudent_admin', 'prudent_analyst')
  @ResponseMessage('Repayment recorded')
  async recordRepayment(
    @CurrentActor() actor: ActorContext,
    @Param('id', uuid) id: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.recordRepaymentHandler.execute(
      new RecordRepaymentCommand(actor, id, parseInput(RecordRepaymentRequestSchema, body)),
    );
    if (result.replayed) {
      res.status(200);
      res.setHeader(IDEMPOTENT_REPLAYED_HEADER, 'true');
    }
    return result.recorded;
  }

  /**
   * Reverse a repayment recorded in error (ADR-034): a compensating entry for the whole amount, with
   * its own reference and a reason. 201 when recorded; re-sending the same reference for the same
   * repayment answers 200 with the ORIGINAL reversal and `Idempotent-Replayed: true`.
   */
  @Post(':id/repayments/:repaymentId/reversal')
  @Idempotent()
  @HttpCode(201)
  @RequireRoles('prudent_admin')
  @ResponseMessage('Repayment reversed')
  async reverseRepayment(
    @CurrentActor() actor: ActorContext,
    @Param('id', uuid) id: string,
    @Param('repaymentId', uuid) repaymentId: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.reverseRepaymentHandler.execute(
      new ReverseRepaymentCommand(actor, id, repaymentId, parseInput(ReverseRepaymentRequestSchema, body)),
    );
    if (result.replayed) {
      res.status(200);
      res.setHeader(IDEMPOTENT_REPLAYED_HEADER, 'true');
    }
    return result.reversal;
  }
}
