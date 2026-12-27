import { z } from 'zod';
import { IsoDateSchema, PersonRefSchema, ReportRefSchema, TimestampSchema } from './primitives';
import { text } from './internal';

// --- Risk alerts and recommendations (ADR-027) -------------------------------------------------

/**
 * procurement_shortfall: a published report's verified volume below expectation (ADR-027).
 * adverse_price: the market price below the projected sale price by more than the threshold.
 * milestone_overdue: a milestone past its due date, unmet. manual: raised by Prudent (ADR-032).
 */
export const ALERT_RULES = ['procurement_shortfall', 'adverse_price', 'milestone_overdue', 'manual'] as const;
export type AlertRule = (typeof ALERT_RULES)[number];
export const ALERT_STATUSES = ['open', 'acknowledged', 'cleared', 'resolved'] as const;
export type AlertStatus = (typeof ALERT_STATUSES)[number];
export const ALERT_SEVERITIES = ['medium', 'high'] as const;
export type AlertSeverity = (typeof ALERT_SEVERITIES)[number];

/** What one published report showed for the alert's rule. `severity` is null when within threshold. */
export const AlertObservationSchema = z.object({
  report: ReportRefSchema,
  expectedVolume: z.string(),
  verifiedVolume: z.string(),
  deviationBps: z.number().int(),
  thresholdBps: z.number().int(),
  severity: z.enum(ALERT_SEVERITIES).nullable(),
  observedAt: TimestampSchema,
});
export type AlertObservation = z.infer<typeof AlertObservationSchema>;

/** The market reading behind an adverse_price alert, as of its latest evaluation. Kobo as strings. */
export const AlertMarketReadingSchema = z.object({
  perUnit: z.string(),
  projectedSalePrice: z.string(),
  procurementPrice: z.string(),
  priceVsProjectedBps: z.number().int(),
  priceVsProcurementBps: z.number().int(),
  origin: z.enum(['market', 'derived']),
  seriesCode: z.string(),
  period: IsoDateSchema,
});
export type AlertMarketReading = z.infer<typeof AlertMarketReadingSchema>;

/** The milestone behind a milestone_overdue alert, as of its latest evaluation. */
export const AlertMilestoneReadingSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  kind: z.string(),
  dueDate: IsoDateSchema,
  daysOverdue: z.number().int(),
});
export type AlertMilestoneReading = z.infer<typeof AlertMilestoneReadingSchema>;

export const RiskAlertSchema = z.object({
  id: z.uuid(),
  transactionId: z.uuid(),
  transactionReference: z.string(),
  rule: z.enum(ALERT_RULES),
  /** What the alert is about, in a line: the rule's name, the milestone's, or Prudent's own title. */
  title: z.string(),
  /** Prudent's account of what it saw (manual alerts); null otherwise. */
  detail: z.string().nullable(),
  status: z.enum(ALERT_STATUSES),
  severity: z.enum(ALERT_SEVERITIES),
  /** The threshold breached; null for a milestone or a manual alert, which have none. */
  thresholdBps: z.number().int().nullable(),
  unit: z.string(),
  /** Shortfall alerts: the latest published report's reading, and every reading. Empty otherwise. */
  latest: AlertObservationSchema.nullable(),
  observations: AlertObservationSchema.array(),
  market: AlertMarketReadingSchema.nullable(),
  milestone: AlertMilestoneReadingSchema.nullable(),
  /** The person who raised a manual alert; null for an alert the rules raised. */
  raisedBy: PersonRefSchema.nullable(),
  raisedAt: TimestampSchema,
  acknowledged: z
    .object({ by: PersonRefSchema, at: TimestampSchema, note: z.string().nullable() })
    .nullable(),
  /** Back within its condition: by a published report (shortfall), or on re-evaluation (scheduled rules). */
  cleared: z.object({ at: TimestampSchema, report: ReportRefSchema.nullable() }).nullable(),
  resolved: z.object({ by: PersonRefSchema, at: TimestampSchema, reason: z.string() }).nullable(),
  updatedAt: TimestampSchema,
});
export type RiskAlert = z.infer<typeof RiskAlertSchema>;

export const AlertListQuerySchema = z
  .object({ status: z.enum(ALERT_STATUSES).optional(), rule: z.enum(ALERT_RULES).optional() })
  .strict();

/** POST /v1/transactions/:id/alerts: Prudent raises an alert from what it saw (ADR-032). */
export const RaiseAlertRequestSchema = z
  .object({ title: text(200), detail: text(4000), severity: z.enum(ALERT_SEVERITIES) })
  .strict();
export type RaiseAlertRequest = z.infer<typeof RaiseAlertRequestSchema>;

/** What one run of the scheduled rules did. */
export const AlertEvaluationSchema = z.object({
  transactions: z.number().int(),
  raised: z.number().int(),
  observed: z.number().int(),
  cleared: z.number().int(),
  /** Transactions whose price could not be judged: no current market price, stale, or simulated. */
  priceUnjudged: z.number().int(),
  /** Transactions busy with another write (a publication, say): left for the next run. */
  skipped: z.number().int(),
  /** Transactions whose evaluation failed; logged, and retried next run. */
  failed: z.number().int(),
});
export type AlertEvaluation = z.infer<typeof AlertEvaluationSchema>;

export const AcknowledgeAlertRequestSchema = z.object({ note: text(2000).optional() }).strict();
export type AcknowledgeAlertRequest = z.infer<typeof AcknowledgeAlertRequestSchema>;
export const ResolveAlertRequestSchema = z.object({ reason: text(2000) }).strict();
export type ResolveAlertRequest = z.infer<typeof ResolveAlertRequestSchema>;

export const RECOMMENDATION_PRIORITIES = ['low', 'medium', 'high'] as const;
export const RESPONSIBLE_PARTIES = ['investee', 'investor', 'prudent'] as const;
export const RECOMMENDATION_STATUSES = ['open', 'done', 'withdrawn'] as const;
/** `?status=&overdue=&responsibleParty=&transactionId=` on GET /v1/recommendations (ADR-032). */
export const RecommendationListQuerySchema = z
  .object({
    status: z.enum(RECOMMENDATION_STATUSES).optional(),
    overdue: z
      .enum(['true', 'false'])
      .transform((v) => v === 'true')
      .optional(),
    responsibleParty: z.enum(RESPONSIBLE_PARTIES).optional(),
    transactionId: z.uuid().optional(),
  })
  .strict();
export type RecommendationListQuery = z.infer<typeof RecommendationListQuerySchema>;

export const CreateRecommendationRequestSchema = z
  .object({
    title: text(200),
    action: text(4000),
    priority: z.enum(RECOMMENDATION_PRIORITIES),
    responsibleParty: z.enum(RESPONSIBLE_PARTIES),
    dueDate: IsoDateSchema.optional(),
    alertId: z.uuid().optional(),
  })
  .strict()
  .refine((r) => r.responsibleParty !== 'investee' || r.dueDate !== undefined, {
    message: 'an action for the investee needs a due date',
    path: ['dueDate'],
  });
export type CreateRecommendationRequest = z.infer<typeof CreateRecommendationRequestSchema>;

export const RespondToRecommendationRequestSchema = z.object({ response: text(2000) }).strict();
export const CompleteRecommendationRequestSchema = z.object({ note: text(2000) }).strict();
export const WithdrawRecommendationRequestSchema = z.object({ reason: text(2000) }).strict();

export const RecommendationSchema = z.object({
  id: z.uuid(),
  transactionId: z.uuid(),
  alertId: z.uuid().nullable(),
  title: z.string(),
  action: z.string(),
  priority: z.enum(RECOMMENDATION_PRIORITIES),
  responsibleParty: z.enum(RESPONSIBLE_PARTIES),
  dueDate: IsoDateSchema.nullable(),
  status: z.enum(RECOMMENDATION_STATUSES),
  /** Open and past its due date. Computed when read (GIAS 15.2). */
  overdue: z.boolean(),
  createdBy: PersonRefSchema,
  createdAt: TimestampSchema,
  investeeResponse: z.object({ by: PersonRefSchema, at: TimestampSchema, text: z.string() }).nullable(),
  closed: z.object({ by: PersonRefSchema, at: TimestampSchema, note: z.string() }).nullable(),
});
export type Recommendation = z.infer<typeof RecommendationSchema>;

// --- Alert emails (ADR-041) --------------------------------------------------------------------

/** What reaches the caller by email. Every choice is OFF until the person turns it on. */
export const NotificationPreferencesSchema = z.object({
  /** An email for each risk alert raised on a transaction the caller's organization can see. */
  alertEmails: z.boolean(),
});
export type NotificationPreferences = z.infer<typeof NotificationPreferencesSchema>;

export const UpdateNotificationPreferencesRequestSchema = z.object({ alertEmails: z.boolean() }).strict();
export type UpdateNotificationPreferencesRequest = z.infer<typeof UpdateNotificationPreferencesRequestSchema>;

/**
 * The outbox event that asks the worker to email ONE person about ONE alert they may read. One event
 * per recipient, so the inbox makes each person's email at-most-once on redelivery. It carries no
 * amounts and no free text: the rule, the severity and the transaction's reference, and a link to the
 * alert on the recipient's own portal, where the rest is behind their sign-in.
 */
export const ALERT_EMAIL_EVENT_TYPE = 'alert.email_requested';

export const AlertEmailRequestedPayloadSchema = z.object({
  /** One address. Re-checked here, not trusted from the row: nodemailer reads "a, b" as two recipients. */
  to: z.email().max(254),
  displayName: z.string(),
  alertId: z.uuid(),
  rule: z.enum(ALERT_RULES),
  severity: z.enum(ALERT_SEVERITIES),
  transactionReference: z.string(),
  raisedAt: TimestampSchema,
  /**
   * The alert on the recipient's portal. Not a credential: it opens only after sign-in. Deliberately
   * not named `link`, which the outbox strips from a dead event because there it IS a credential
   * (invitations, resets): stripped, a parked alert email could never be replayed.
   */
  alertLink: z.url(),
  /** Where the recipient turns these emails off. */
  settingsLink: z.url(),
});
export type AlertEmailRequestedPayload = z.infer<typeof AlertEmailRequestedPayloadSchema>;
