import {
  type AcceptInvitationRequestSchema,
  AccessGrantSchema,
  type AchieveMilestoneRequestSchema,
  ActivityEntrySchema,
  type AlertListQuerySchema,
  AlertEvaluationSchema,
  type AmendTransactionRequestSchema,
  AmendTransactionResponseSchema,
  AuditEntrySchema,
  AuditVerificationSchema,
  BookExposureSchema,
  type ChangeMembershipRequestSchema,
  type CloseTransactionRequestSchema,
  type CreateInvitationRequestSchema,
  type CreateMilestoneRequestSchema,
  type CreateOrganizationRequestSchema,
  type CreateRecommendationRequestSchema,
  type CreateReportRequestSchema,
  type CreateTransactionRequestSchema,
  type EvidenceUploadFieldsSchema,
  type InvitationListQuerySchema,
  InvitationPreviewSchema,
  InvitationSchema,
  MarketExposureSchema,
  MarketSeriesSchema,
  MeSchema,
  NotificationPreferencesSchema,
  type UpdateNotificationPreferencesRequestSchema,
  MembershipSchema,
  type MilestoneListQuerySchema,
  MilestoneSchema,
  MonitoringReportSchema,
  type ObservationQuerySchema,
  type OrganizationListQuerySchema,
  OrganizationProfileSchema,
  type PageMeta,
  type PasswordResetConfirmSchema,
  type PasswordResetRequestSchema,
  PortfolioExposureSchema,
  type RaiseAlertRequestSchema,
  RecommendationSchema,
  type RecommendationListQuerySchema,
  type RecordRepaymentRequestSchema,
  RecordedRepaymentSchema,
  RepaymentSchema,
  type ReportListQuerySchema,
  type ReturnReportRequestSchema,
  type ReverseRepaymentRequestSchema,
  RiskAlertSchema,
  SeriesObservationSchema,
  SessionSchema,
  type SignInRequestSchema,
  TransactionAmendmentSchema,
  TransactionMarketSchema,
  TransactionSchema,
  type UpdateMilestoneRequestSchema,
  type UpdateOrganizationContactRequestSchema,
  type UpdateOrganizationRequestSchema,
  type UpdateReportRequestSchema,
  IDEMPOTENCY_KEY_HEADER,
} from '@ark-prudent/contracts';
import { z } from 'zod';
import type { PrudentClient } from './client';

/** `?perPage=&cursor=` on every list. Pass the previous page's `nextCursor` to read the next. */
export type PageParams = { perPage?: number; cursor?: string };
/** One page of a list. `nextCursor: null` is the last page. */
export type Paged<T> = { items: T[]; perPage: number; nextCursor: string | null };
/** A write that is idempotent by reference: `replayed` is true when nothing new was recorded. */
export type Recorded<T> = { data: T; replayed: boolean };
/** A file the API returned as bytes (evidence content, the audit export). */
export type Download = { bytes: Uint8Array; contentType: string; fileName: string | null };

type In<S extends z.ZodType> = z.input<S>;
type Query = Record<string, string | number | boolean | undefined>;

const enc = encodeURIComponent;
const NULL = z.null();

function withQuery(path: string, query: Query = {}): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v !== undefined) params.set(k, String(v));
  const s = params.toString();
  return s ? `${path}?${s}` : path;
}

/**
 * Options of a money write (ADR-009). `idempotencyKey` is sent as `Idempotency-Key`: generate one
 * per intended write and reuse it on every retry of that write, so a retry after a timeout can never
 * apply it twice. The replay is reported as `replayed: true` where the method returns it.
 */
export type WriteOptions = { idempotencyKey?: string };

/**
 * The prudent-platform API, one method per route, grouped by feature (ADR-024). Every response is
 * validated against its contract; a mismatch is a ContractViolationError, an error status a
 * PrudentApiError with the error envelope. Paths, verbs and roles are in docs/api/api-overview.md.
 */
export function createPrudentApi(client: PrudentClient) {
  const get = <S extends z.ZodType>(path: string, schema: S, query?: Query) =>
    client.request(withQuery(path, query), schema);
  const write = <S extends z.ZodType>(
    method: 'POST' | 'PATCH',
    path: string,
    schema: S,
    body?: unknown,
    opts: WriteOptions = {},
  ) =>
    client.call(path, schema, {
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      headers: {
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(opts.idempotencyKey === undefined ? {} : { [IDEMPOTENCY_KEY_HEADER]: opts.idempotencyKey }),
      },
    });
  const post = async <S extends z.ZodType>(path: string, schema: S, body?: unknown, opts?: WriteOptions) =>
    (await write('POST', path, schema, body, opts)).data;
  const patch = async <S extends z.ZodType>(path: string, schema: S, body: unknown) =>
    (await write('PATCH', path, schema, body)).data;
  const recorded = async <S extends z.ZodType>(
    path: string,
    schema: S,
    body: unknown,
    opts?: WriteOptions,
  ): Promise<Recorded<z.infer<S>>> => {
    const r = await write('POST', path, schema, body, opts);
    return { data: r.data, replayed: r.replayed };
  };
  async function list<S extends z.ZodType>(
    path: string,
    item: S,
    query: Query = {},
  ): Promise<Paged<z.infer<S>>> {
    const r = await client.call(withQuery(path, query), z.array(item));
    const meta: PageMeta = r.meta ?? { perPage: r.data.length, nextCursor: null };
    return { items: r.data, perPage: meta.perPage, nextCursor: meta.nextCursor };
  }

  return {
    auth: {
      signIn: (body: In<typeof SignInRequestSchema>) => post('/v1/auth/sign-in', SessionSchema, body),
      signOut: () => post('/v1/auth/sign-out', NULL),
      requestPasswordReset: (body: In<typeof PasswordResetRequestSchema>) =>
        post('/v1/auth/password-reset', NULL, body),
      confirmPasswordReset: (body: In<typeof PasswordResetConfirmSchema>) =>
        post('/v1/auth/password-reset/confirm', NULL, body),
    },

    me: () => get('/v1/me', MeSchema),

    /** The caller's own email preferences (ADR-041). */
    notifications: {
      get: () => get('/v1/me/notifications', NotificationPreferencesSchema),
      update: (body: In<typeof UpdateNotificationPreferencesRequestSchema>) =>
        patch('/v1/me/notifications', NotificationPreferencesSchema, body),
    },

    organizations: {
      list: (q: In<typeof OrganizationListQuerySchema> & PageParams = {}) =>
        list('/v1/organizations', OrganizationProfileSchema, q),
      get: (id: string) => get(`/v1/organizations/${enc(id)}`, OrganizationProfileSchema),
      create: (body: In<typeof CreateOrganizationRequestSchema>) =>
        post('/v1/organizations', OrganizationProfileSchema, body),
      update: (id: string, body: In<typeof UpdateOrganizationRequestSchema>) =>
        patch(`/v1/organizations/${enc(id)}`, OrganizationProfileSchema, body),
      updateContact: (id: string, body: In<typeof UpdateOrganizationContactRequestSchema>) =>
        patch(`/v1/organizations/${enc(id)}/contact`, OrganizationProfileSchema, body),
      verify: (id: string, reference: string) =>
        post(`/v1/organizations/${enc(id)}/verify`, OrganizationProfileSchema, { reference }),
      suspend: (id: string, reason: string) =>
        post(`/v1/organizations/${enc(id)}/suspend`, OrganizationProfileSchema, { reason }),
      reactivate: (id: string, reason: string) =>
        post(`/v1/organizations/${enc(id)}/reactivate`, OrganizationProfileSchema, { reason }),
      archive: (id: string, reason: string) =>
        post(`/v1/organizations/${enc(id)}/archive`, OrganizationProfileSchema, { reason }),
      memberships: (id: string, q: PageParams = {}) =>
        list(`/v1/organizations/${enc(id)}/memberships`, MembershipSchema, q),
    },

    memberships: {
      changeRole: (id: string, body: In<typeof ChangeMembershipRequestSchema>) =>
        patch(`/v1/memberships/${enc(id)}`, MembershipSchema, body),
      suspend: (id: string, reason: string) =>
        post(`/v1/memberships/${enc(id)}/suspend`, MembershipSchema, { reason }),
      reactivate: (id: string, reason: string) =>
        post(`/v1/memberships/${enc(id)}/reactivate`, MembershipSchema, { reason }),
      end: (id: string, reason: string) =>
        post(`/v1/memberships/${enc(id)}/end`, MembershipSchema, { reason }),
    },

    invitations: {
      list: (q: In<typeof InvitationListQuerySchema> & PageParams = {}) =>
        list('/v1/invitations', InvitationSchema, q),
      create: (body: In<typeof CreateInvitationRequestSchema>) =>
        post('/v1/invitations', InvitationSchema, body),
      resend: (id: string) => post(`/v1/invitations/${enc(id)}/resend`, InvitationSchema),
      revoke: (id: string) => post(`/v1/invitations/${enc(id)}/revoke`, InvitationSchema),
      /** Public: what the set-password page shows for an invitation token. */
      lookup: (token: string) => post('/v1/invitations/lookup', InvitationPreviewSchema, { token }),
      /** Public: set a password and sign in. */
      accept: (body: In<typeof AcceptInvitationRequestSchema>) =>
        post('/v1/invitations/accept', SessionSchema, body),
    },

    transactions: {
      list: (q: PageParams = {}) => list('/v1/transactions', TransactionSchema, q),
      get: (id: string) => get(`/v1/transactions/${enc(id)}`, TransactionSchema),
      create: (body: In<typeof CreateTransactionRequestSchema>, opts?: WriteOptions) =>
        post('/v1/transactions', TransactionSchema, body, opts),
      close: (id: string, body: In<typeof CloseTransactionRequestSchema>, opts?: WriteOptions) =>
        post(`/v1/transactions/${enc(id)}/close`, TransactionSchema, body, opts),
      accessGrants: (id: string, q: PageParams = {}) =>
        list(`/v1/transactions/${enc(id)}/access-grants`, AccessGrantSchema, q),
      amendments: (id: string, q: PageParams = {}) =>
        list(`/v1/transactions/${enc(id)}/amendments`, TransactionAmendmentSchema, q),
      amend: (id: string, body: In<typeof AmendTransactionRequestSchema>, opts?: WriteOptions) =>
        post(`/v1/transactions/${enc(id)}/amendments`, AmendTransactionResponseSchema, body, opts),
      activity: (id: string, q: PageParams = {}) =>
        list(`/v1/transactions/${enc(id)}/activity`, ActivityEntrySchema, q),
      market: (id: string) => get(`/v1/transactions/${enc(id)}/market`, TransactionMarketSchema),
      repayments: {
        list: (id: string, q: PageParams = {}) =>
          list(`/v1/transactions/${enc(id)}/repayments`, RepaymentSchema, q),
        record: (id: string, body: In<typeof RecordRepaymentRequestSchema>, opts?: WriteOptions) =>
          recorded(`/v1/transactions/${enc(id)}/repayments`, RecordedRepaymentSchema, body, opts),
        reverse: (
          id: string,
          repaymentId: string,
          body: In<typeof ReverseRepaymentRequestSchema>,
          opts?: WriteOptions,
        ) =>
          recorded(
            `/v1/transactions/${enc(id)}/repayments/${enc(repaymentId)}/reversal`,
            RecordedRepaymentSchema,
            body,
            opts,
          ),
      },
    },

    exposure: {
      portfolio: () => get('/v1/portfolio/exposure', PortfolioExposureSchema),
      book: () => get('/v1/book/exposure', BookExposureSchema),
      market: () => get('/v1/market/exposure', MarketExposureSchema),
    },

    market: {
      series: () => get('/v1/market/series', z.array(MarketSeriesSchema)),
      observations: (code: string, q: In<typeof ObservationQuerySchema> = {}) =>
        get(`/v1/market/series/${enc(code)}/observations`, z.array(SeriesObservationSchema), q),
    },

    reports: {
      list: (q: In<typeof ReportListQuerySchema> & PageParams = {}) =>
        list('/v1/reports', MonitoringReportSchema, q),
      forTransaction: (transactionId: string, q: PageParams = {}) =>
        list(`/v1/transactions/${enc(transactionId)}/reports`, MonitoringReportSchema, q),
      get: (id: string) => get(`/v1/reports/${enc(id)}`, MonitoringReportSchema),
      draft: (transactionId: string, body: In<typeof CreateReportRequestSchema>) =>
        post(`/v1/transactions/${enc(transactionId)}/reports`, MonitoringReportSchema, body),
      update: (id: string, body: In<typeof UpdateReportRequestSchema>) =>
        patch(`/v1/reports/${enc(id)}`, MonitoringReportSchema, body),
      submit: (id: string) => post(`/v1/reports/${enc(id)}/submit`, MonitoringReportSchema),
      return: (id: string, body: In<typeof ReturnReportRequestSchema>) =>
        post(`/v1/reports/${enc(id)}/return`, MonitoringReportSchema, body),
      publish: (id: string, issuesFound: boolean) =>
        post(`/v1/reports/${enc(id)}/publish`, MonitoringReportSchema, { issuesFound }),
      /** Multipart upload of one file; returns the report with its evidence. */
      attachEvidence: async (
        id: string,
        file: Blob,
        fileName: string,
        /** The form fields of EvidenceUploadFieldsSchema, as strings (multipart has no types). */
        fields: { [K in keyof In<typeof EvidenceUploadFieldsSchema>]?: string },
      ) => {
        const form = new FormData();
        for (const [k, v] of Object.entries(fields)) if (v !== undefined) form.set(k, v);
        form.set('file', file, fileName);
        return (
          await client.call(`/v1/reports/${enc(id)}/evidence`, MonitoringReportSchema, {
            method: 'POST',
            body: form,
          })
        ).data;
      },
      /** The stored bytes of one evidence item, exactly as uploaded. */
      evidenceContent: async (id: string, evidenceId: string): Promise<Download> => {
        const res = await client.send(`/v1/reports/${enc(id)}/evidence/${enc(evidenceId)}/content`, {
          accept: '*/*',
        });
        const disposition = res.headers.get('content-disposition') ?? '';
        const name = /filename\*=UTF-8''([^;]+)/.exec(disposition)?.[1];
        return {
          bytes: new Uint8Array(await res.arrayBuffer()),
          contentType: res.headers.get('content-type') ?? 'application/octet-stream',
          fileName: name ? decodeURIComponent(name) : null,
        };
      },
    },

    milestones: {
      list: (q: In<typeof MilestoneListQuerySchema> & PageParams = {}) =>
        list('/v1/milestones', MilestoneSchema, q),
      forTransaction: (transactionId: string, q: PageParams = {}) =>
        list(`/v1/transactions/${enc(transactionId)}/milestones`, MilestoneSchema, q),
      get: (id: string) => get(`/v1/milestones/${enc(id)}`, MilestoneSchema),
      set: (transactionId: string, body: In<typeof CreateMilestoneRequestSchema>) =>
        post(`/v1/transactions/${enc(transactionId)}/milestones`, MilestoneSchema, body),
      revise: (id: string, body: In<typeof UpdateMilestoneRequestSchema>) =>
        patch(`/v1/milestones/${enc(id)}`, MilestoneSchema, body),
      achieve: (id: string, body: In<typeof AchieveMilestoneRequestSchema>) =>
        post(`/v1/milestones/${enc(id)}/achieve`, MilestoneSchema, body),
      cancel: (id: string, reason: string) =>
        post(`/v1/milestones/${enc(id)}/cancel`, MilestoneSchema, { reason }),
    },

    alerts: {
      list: (q: In<typeof AlertListQuerySchema> & PageParams = {}) => list('/v1/alerts', RiskAlertSchema, q),
      forTransaction: (transactionId: string, q: PageParams = {}) =>
        list(`/v1/transactions/${enc(transactionId)}/alerts`, RiskAlertSchema, q),
      get: (id: string) => get(`/v1/alerts/${enc(id)}`, RiskAlertSchema),
      raise: (transactionId: string, body: In<typeof RaiseAlertRequestSchema>) =>
        post(`/v1/transactions/${enc(transactionId)}/alerts`, RiskAlertSchema, body),
      acknowledge: (id: string, note?: string) =>
        post(`/v1/alerts/${enc(id)}/acknowledge`, RiskAlertSchema, note === undefined ? {} : { note }),
      resolve: (id: string, reason: string) =>
        post(`/v1/alerts/${enc(id)}/resolve`, RiskAlertSchema, { reason }),
      /** Run the scheduled rules now, for the caller's tenant. */
      evaluate: () => post('/v1/alerts/evaluate', AlertEvaluationSchema),
    },

    recommendations: {
      list: (q: In<typeof RecommendationListQuerySchema> & PageParams = {}) =>
        list('/v1/recommendations', RecommendationSchema, q),
      forTransaction: (transactionId: string, q: PageParams = {}) =>
        list(`/v1/transactions/${enc(transactionId)}/recommendations`, RecommendationSchema, q),
      record: (transactionId: string, body: In<typeof CreateRecommendationRequestSchema>) =>
        post(`/v1/transactions/${enc(transactionId)}/recommendations`, RecommendationSchema, body),
      respond: (id: string, response: string) =>
        post(`/v1/recommendations/${enc(id)}/response`, RecommendationSchema, { response }),
      complete: (id: string, note: string) =>
        post(`/v1/recommendations/${enc(id)}/complete`, RecommendationSchema, { note }),
      withdraw: (id: string, reason: string) =>
        post(`/v1/recommendations/${enc(id)}/withdraw`, RecommendationSchema, { reason }),
    },

    audit: {
      list: (q: { type?: string } & PageParams = {}) => list('/v1/audit', AuditEntrySchema, q),
      verify: () => get('/v1/audit/verify', AuditVerificationSchema),
      /**
       * The whole trail and its seals as a JSON Lines file to verify offline (ADR-042). Recorded in
       * the trail as `audit.exported`. A long trail takes a while to write, hence the longer deadline.
       */
      export: async (): Promise<Download> => {
        const res = await client.send('/v1/audit/export', {
          method: 'POST',
          accept: '*/*',
          signal: AbortSignal.timeout(60_000),
        });
        const disposition = res.headers.get('content-disposition') ?? '';
        const name = /filename\*=UTF-8''([^;]+)/.exec(disposition)?.[1];
        return {
          bytes: new Uint8Array(await res.arrayBuffer()),
          contentType: res.headers.get('content-type') ?? 'application/x-ndjson',
          fileName: name ? decodeURIComponent(name) : null,
        };
      },
    },
  };
}

export type PrudentApi = ReturnType<typeof createPrudentApi>;

/**
 * Every item of a paged list, following `nextCursor` to the end. For exports and small books; a
 * screen should page.
 */
export async function* allPages<T>(read: (cursor?: string) => Promise<Paged<T>>): AsyncGenerator<T> {
  let cursor: string | undefined;
  do {
    const page = await read(cursor);
    yield* page.items;
    cursor = page.nextCursor ?? undefined;
  } while (cursor !== undefined);
}
