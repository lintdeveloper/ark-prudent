import { z } from 'zod';
import { PersonRefSchema, TimestampSchema } from './primitives';

/** Organizations, the signed-in person and memberships (ADR-023). */
/** An organization's category. `type`, lowercase, as Stripe, Paystack and GitHub name a category. */
export const ORGANIZATION_TYPES = ['prudent', 'investor', 'investee'] as const;
export type OrganizationType = (typeof ORGANIZATION_TYPES)[number];

export const OrganizationSchema = z.object({
  id: z.uuid(),
  type: z.enum(ORGANIZATION_TYPES),
  name: z.string(),
  status: z.enum(['active', 'suspended', 'archived']),
  createdAt: TimestampSchema,
});
export type Organization = z.infer<typeof OrganizationSchema>;

export const OrganizationRefSchema = z.object({ id: z.uuid(), name: z.string() });

/** GET /v1/me: who the caller is, as resolved from the database (not from the token alone). */
export const MeSchema = z.object({
  user: z.object({ id: z.uuid(), displayName: z.string() }),
  organization: OrganizationSchema,
  role: z.string(),
});
export type Me = z.infer<typeof MeSchema>;

export const MembershipSchema = z.object({
  id: z.uuid(),
  userId: z.uuid(),
  email: z.string().nullable(),
  displayName: z.string(),
  role: z.string(),
  status: z.enum(['active', 'suspended', 'ended']),
  effectiveFrom: TimestampSchema,
  effectiveTo: TimestampSchema.nullable(),
  /** Why and when the status last changed (suspended, reactivated or ended); null if it never has. */
  statusReason: z.string().nullable(),
  statusChangedAt: TimestampSchema.nullable(),
});
export type Membership = z.infer<typeof MembershipSchema>;

export const MembershipStatusRequestSchema = z
  .object({ reason: z.string().trim().min(1).max(1000) })
  .strict();
export const ChangeMembershipRequestSchema = z
  .object({
    role: z.enum(['prudent_admin', 'prudent_analyst', 'prudent_verifier', 'investor', 'investee']),
    reason: z.string().trim().min(1).max(1000),
  })
  .strict();
export type ChangeMembershipRequest = z.infer<typeof ChangeMembershipRequestSchema>;

/**
 * Organization profiles (ADR-031). An investee or investor as Prudent records it: who the company
 * is in law, how to reach it, and whether Prudent has checked it. No personal identifiers (BVN,
 * NIN, director IDs) and no bank details: only the outcome of a verification.
 */

/** CAC registration types. RC, BN and IT numbers overlap, so a number means nothing without its type. */
export const REGISTRATION_TYPES = ['RC', 'BN', 'IT', 'LLP', 'LP'] as const;
export type RegistrationType = (typeof REGISTRATION_TYPES)[number];

// The bound applies to the input as sent, before trimming, so it bounds the request too.
const text = (max: number) => z.string().max(max).trim().min(1);
const CountrySchema = z.string().regex(/^[A-Z]{2}$/, 'an ISO 3166 two-letter country code');
const PREFIX = /^(RC|BN|IT|LLP|LP)[\s-]*/i;
/** The CAC number as the register prints it, digits only; a pasted "RC 1234567" is accepted. */
const RegistrationNumberSchema = z
  .string()
  .max(40)
  .trim()
  .refine((v) => /^[0-9]{1,8}$/.test(v.replace(PREFIX, '').replace(/\s+/g, '')), 'up to 8 digits');
/** The number without its prefix. */
const digitsOf = (v: string) => v.replace(PREFIX, '').replace(/\s+/g, '');
/**
 * A pasted prefix must agree with `registrationType`: "BN 1234567" sent as an RC registration is a
 * different company, so it is refused rather than silently re-typed. A prefixed number sent
 * without a type is refused too, as the prefix cannot be checked against the type on record.
 */
function registrationAgrees(
  v: { registrationType?: string | null; registrationNumber?: string | null },
  ctx: z.RefinementCtx,
): void {
  const prefix = v.registrationNumber?.match(PREFIX)?.[1]?.toUpperCase();
  if (!prefix) return;
  if (!v.registrationType)
    ctx.addIssue({
      code: 'custom',
      path: ['registrationType'],
      message: `give the registration type with a number that names one (${prefix})`,
    });
  else if (prefix !== v.registrationType)
    ctx.addIssue({
      code: 'custom',
      path: ['registrationNumber'],
      message: `the number names a ${prefix} registration, not ${v.registrationType}`,
    });
}
const stripPrefix = <T extends { registrationNumber?: string | null }>(v: T): T =>
  v.registrationNumber ? { ...v, registrationNumber: digitsOf(v.registrationNumber) } : v;
const ContactSchema = z
  .object({
    name: text(160).nullable().optional(),
    email: z.email().max(254).nullable().optional(),
    phone: z
      .string()
      .trim()
      .regex(/^\+?[0-9][0-9 ()-]{6,28}$/, 'a phone number, digits with an optional leading +')
      .nullable()
      .optional(),
  })
  .strict();
const CommoditiesSchema = z.array(text(60)).max(20);

export const OrganizationProfileSchema = OrganizationSchema.extend({
  tradingName: z.string().nullable(),
  country: z.string(),
  registration: z.object({ type: z.enum(REGISTRATION_TYPES), number: z.string() }).nullable(),
  taxId: z.string().nullable(),
  address: z.string().nullable(),
  contact: z.object({
    name: z.string().nullable(),
    email: z.string().nullable(),
    phone: z.string().nullable(),
  }),
  commodities: z.array(z.string()),
  verification: z.object({ by: PersonRefSchema, at: TimestampSchema, reference: z.string() }).nullable(),
  updatedAt: TimestampSchema,
});
export type OrganizationProfile = z.infer<typeof OrganizationProfileSchema>;

export const CreateOrganizationRequestSchema = z
  .object({
    type: z.enum(['investor', 'investee']),
    name: text(200),
    tradingName: text(200).optional(),
    country: CountrySchema.default('NG'),
    registrationType: z.enum(REGISTRATION_TYPES).optional(),
    registrationNumber: RegistrationNumberSchema.optional(),
    taxId: text(40).optional(),
    address: text(500).optional(),
    contact: ContactSchema.optional(),
    commodities: CommoditiesSchema.optional(),
    /** Create it even though an organization with a very similar name exists. */
    confirmDuplicate: z.boolean().default(false),
  })
  .strict()
  .superRefine(registrationAgrees)
  .transform(stripPrefix);
export type CreateOrganizationRequest = z.infer<typeof CreateOrganizationRequestSchema>;

/** Prudent's change to a profile. `null` clears an optional field. A reason is always recorded. */
export const UpdateOrganizationRequestSchema = z
  .object({
    name: text(200).optional(),
    tradingName: text(200).nullable().optional(),
    country: CountrySchema.optional(),
    registrationType: z.enum(REGISTRATION_TYPES).nullable().optional(),
    registrationNumber: RegistrationNumberSchema.nullable().optional(),
    taxId: text(40).nullable().optional(),
    address: text(500).nullable().optional(),
    contact: ContactSchema.optional(),
    commodities: CommoditiesSchema.optional(),
    reason: text(1000),
  })
  .strict()
  .refine((v) => Object.keys(v).some((k) => k !== 'reason'), { message: 'change at least one field' })
  .superRefine(registrationAgrees)
  .transform(stripPrefix);
export type UpdateOrganizationRequest = z.infer<typeof UpdateOrganizationRequestSchema>;

/** A member keeping its own organization's contact details current. */
export const UpdateOrganizationContactRequestSchema = ContactSchema.refine((v) => Object.keys(v).length > 0, {
  message: 'change at least one contact detail',
});
export type UpdateOrganizationContactRequest = z.infer<typeof UpdateOrganizationContactRequestSchema>;

export const OrganizationStatusRequestSchema = z.object({ reason: text(1000) }).strict();
export const VerifyOrganizationRequestSchema = z
  .object({
    /** Where the check is recorded: a CAC search receipt, a provider's reference, a file note. */
    reference: text(120),
  })
  .strict();
export type VerifyOrganizationRequest = z.infer<typeof VerifyOrganizationRequestSchema>;

export const OrganizationListQuerySchema = z
  .object({
    type: z.enum(['prudent', 'investor', 'investee']).optional(),
    status: z.enum(['active', 'suspended', 'archived']).optional(),
  })
  .strict();
