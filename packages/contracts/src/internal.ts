import { z } from 'zod';

/** A required, trimmed, bounded string. Internal to the contracts; not exported from the package. */
export const text = (max: number) => z.string().trim().min(1).max(max);
