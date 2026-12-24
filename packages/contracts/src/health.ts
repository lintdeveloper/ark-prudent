import { z } from 'zod';

export const DependencyCheckSchema = z.object({
  status: z.enum(['up', 'down']),
  latencyMs: z.number().nonnegative().optional(),
  /** Short, non-sensitive reason. Never a connection string or stack trace. */
  reason: z.string().max(200).optional(),
});

export const HealthStatusSchema = z.object({
  status: z.enum(['ok', 'unavailable']),
  service: z.string(),
  version: z.string(),
  time: z.iso.datetime(),
  checks: z.record(z.string(), DependencyCheckSchema),
});

export type DependencyCheck = z.infer<typeof DependencyCheckSchema>;
export type HealthStatus = z.infer<typeof HealthStatusSchema>;
