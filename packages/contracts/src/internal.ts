import { z } from 'zod';

/** A required, trimmed, bounded string. Internal to the contracts; not exported from the package. */
// The bound applies to the input as sent, before trimming, so it bounds the request too.
export const text = (max: number) => z.string().max(max).trim().min(1);
