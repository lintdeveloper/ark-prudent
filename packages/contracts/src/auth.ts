import { z } from 'zod';
import { ORGANIZATION_TYPES } from './organizations';
import { TimestampSchema } from './primitives';

/**
 * Authentication and invitation contracts (ADR-013, ADR-018). Passwords are 12-128 characters with
 * no composition rules (OWASP / NIST 800-63B); the bounds are repeated here so the request is refused
 * at the edge with a field error, before any hashing work is done.
 */
export const PASSWORD_RULES = { min: 12, max: 128 } as const;
const PasswordSchema = z
  .string()
  .min(PASSWORD_RULES.min, `use at least ${PASSWORD_RULES.min} characters`)
  .max(PASSWORD_RULES.max, `use at most ${PASSWORD_RULES.max} characters`);
/** Trimmed and lowercased BEFORE validation, so a pasted address with a stray space is accepted. */
const EmailSchema = z.string().max(254).trim().toLowerCase().pipe(z.email().max(254));
/** An emailed link's token: 32 random bytes as base64url (invitations), or Better Auth's 24-char id (reset). */
const LinkTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{16,128}$/, 'not a valid link token');

export const SignInRequestSchema = z
  .object({ email: EmailSchema, password: z.string().min(1).max(PASSWORD_RULES.max) })
  .strict();
export type SignInRequest = z.infer<typeof SignInRequestSchema>;

/**
 * A signed-in session. `token` is for the PORTAL SERVER: it keeps it in an encrypted, HttpOnly cookie
 * and sends it as `Authorization: Bearer`. It must never reach browser JavaScript (ADR-018).
 */
export const SessionSchema = z.object({
  token: z.string(),
  expiresAt: TimestampSchema,
  user: z.object({ email: z.string(), displayName: z.string() }),
});
export type Session = z.infer<typeof SessionSchema>;

export const PasswordResetRequestSchema = z.object({ email: EmailSchema }).strict();
export const PasswordResetConfirmSchema = z
  .object({ token: LinkTokenSchema, password: PasswordSchema })
  .strict();

export const INVITATION_STATUSES = ['pending', 'accepted', 'revoked', 'expired'] as const;
export type InvitationStatus = (typeof INVITATION_STATUSES)[number];

const OrganizationWithTypeSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  type: z.enum(ORGANIZATION_TYPES),
});

export const InvitationSchema = z.object({
  id: z.uuid(),
  email: z.string(),
  displayName: z.string(),
  organization: OrganizationWithTypeSchema,
  role: z.string(),
  /** `expired` is computed from `expiresAt`; it is never stored. */
  status: z.enum(INVITATION_STATUSES),
  expiresAt: TimestampSchema,
  invitedBy: z.object({ id: z.uuid(), displayName: z.string() }),
  acceptedAt: TimestampSchema.nullable(),
  revokedAt: TimestampSchema.nullable(),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
});
export type Invitation = z.infer<typeof InvitationSchema>;

export const CreateInvitationRequestSchema = z
  .object({
    email: EmailSchema,
    displayName: z.string().trim().min(1).max(120),
    organizationId: z.uuid(),
    role: z.enum(['prudent_admin', 'prudent_analyst', 'prudent_verifier', 'investor', 'investee']),
  })
  .strict();
export type CreateInvitationRequest = z.infer<typeof CreateInvitationRequestSchema>;

export const InvitationListQuerySchema = z.object({ status: z.enum(INVITATION_STATUSES).optional() });

/** What the set-password page shows before the invitee chooses a password. */
export const InvitationPreviewSchema = z.object({
  email: z.string(),
  displayName: z.string(),
  organization: z.object({ name: z.string(), type: z.enum(ORGANIZATION_TYPES) }),
  role: z.string(),
  expiresAt: TimestampSchema,
});
export type InvitationPreview = z.infer<typeof InvitationPreviewSchema>;

export const InvitationTokenQuerySchema = z.object({ token: LinkTokenSchema }).strict();
export const AcceptInvitationRequestSchema = z
  .object({ token: LinkTokenSchema, password: PasswordSchema })
  .strict();

/**
 * Outbox events that ask the worker to send an email. The payload carries the link (with its raw
 * token) because the worker cannot rebuild it; the worker deletes the link from the stored event once
 * the email is handed to the mail server.
 */
export const EMAIL_EVENT_TYPES = {
  invitation: 'invitation.email_requested',
  passwordReset: 'password_reset.email_requested',
} as const;

export const EmailRequestedPayloadSchema = z.object({
  to: z.string(),
  displayName: z.string(),
  link: z.url().optional(),
  organizationName: z.string().optional(),
  invitedBy: z.string().optional(),
  expiresAt: TimestampSchema,
});
export type EmailRequestedPayload = z.infer<typeof EmailRequestedPayloadSchema>;
