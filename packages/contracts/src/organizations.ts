import { z } from 'zod';
import { OrganizationSchema, PersonRefSchema, TimestampSchema } from './monitoring';

/**
 * Organization profiles (ADR-031). An investee or investor as Prudent records it: who the company
 * is in law, how to reach it, and whether Prudent has checked it. No personal identifiers (BVN,
 * NIN, director IDs) and no bank details: only the outcome of a verification.
 */

/** CAC registration types. RC, BN and IT numbers overlap, so a number means nothing without its type. */
export const REGISTRATION_TYPES = ['RC', 'BN', 'IT', 'LLP', 'LP'] as const;
export type RegistrationType = (typeof REGISTRATION_TYPES)[number];

const text = (max: number) => z.string().trim().min(1).max(max);
/** The CAC number as the register prints it, digits only; a pasted "RC 1234567" is accepted. */
const RegistrationNumberSchema = z
  .string()
  .trim()
  .transform((v) => v.replace(/^(RC|BN|IT|LLP|LP)[\s-]*/i, '').replace(/\s+/g, ''))
  .pipe(z.string().regex(/^[0-9]{1,8}$/, 'up to 8 digits'));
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
    country: z
      .string()
      .regex(/^[A-Z]{2}$/, 'an ISO 3166 two-letter country code')
      .default('NG'),
    registrationType: z.enum(REGISTRATION_TYPES).optional(),
    registrationNumber: RegistrationNumberSchema.optional(),
    taxId: text(40).optional(),
    address: text(500).optional(),
    contact: ContactSchema.optional(),
    commodities: CommoditiesSchema.optional(),
    /** Create it even though an organization with a very similar name exists. */
    confirmDuplicate: z.boolean().default(false),
  })
  .strict();
export type CreateOrganizationRequest = z.infer<typeof CreateOrganizationRequestSchema>;

/** Prudent's change to a profile. `null` clears an optional field. A reason is always recorded. */
export const UpdateOrganizationRequestSchema = z
  .object({
    name: text(200).optional(),
    tradingName: text(200).nullable().optional(),
    registrationType: z.enum(REGISTRATION_TYPES).nullable().optional(),
    registrationNumber: RegistrationNumberSchema.nullable().optional(),
    taxId: text(40).nullable().optional(),
    address: text(500).nullable().optional(),
    contact: ContactSchema.optional(),
    commodities: CommoditiesSchema.optional(),
    reason: text(1000),
  })
  .strict()
  .refine((v) => Object.keys(v).some((k) => k !== 'reason'), { message: 'change at least one field' });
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
