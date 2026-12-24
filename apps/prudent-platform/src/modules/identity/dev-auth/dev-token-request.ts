import { ROLES } from '@ark-prudent/auth';
import { z } from 'zod';

/** Fixed tenant used when a request names none, so a quick `curl` needs no body at all. */
export const DEV_DEFAULT_TENANT_ID = '01940000-0000-7000-8000-00000000de01';

/** Body of POST /dev/auth/token. Every field is optional; the defaults give an all-roles admin. */
export const DevTokenRequestSchema = z
  .object({
    tenantId: z.uuid().default(DEV_DEFAULT_TENANT_ID),
    subject: z
      .string()
      .regex(/^[A-Za-z0-9._:@-]{1,128}$/, 'letters, digits and . _ : @ - only (max 128)')
      .default('dev-user'),
    actorKind: z.enum(['user', 'service', 'agent']).default('user'),
    roles: z.array(z.enum(ROLES)).max(ROLES.length).default(['platform_admin']),
    actingAgent: z
      .string()
      .regex(/^[A-Za-z0-9._:@-]{1,128}$/)
      .optional(),
    expiresInSeconds: z.number().int().min(60).max(86_400).default(3_600),
  })
  .strict();

export type DevTokenRequestBody = z.infer<typeof DevTokenRequestSchema>;
