import { AppEnvironmentSchema, httpUrlField, parseEnv } from '@ark-prudent/validation';
import { z } from 'zod';

const PortalEnvSchema = z.object({ APP_ENV: AppEnvironmentSchema, PRUDENT_API_URL: httpUrlField });
export type PortalEnv = z.infer<typeof PortalEnvSchema>;

/** Read at REQUEST time (pages are dynamic), so one build artefact can be promoted between environments. */
export function portalEnv(): PortalEnv {
  return parseEnv(PortalEnvSchema, process.env);
}
