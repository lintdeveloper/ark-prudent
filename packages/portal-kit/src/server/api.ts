import 'server-only';
import { createPrudentApi, createPrudentClient } from '@ark-prudent/api-client';
import type { PortalEnv } from './env.js';

export type PrudentApi = ReturnType<typeof createPrudentApi>;

/** An API client acting for one end user: their session token, their address, the portal's key. */
export function apiAs(env: PortalEnv, token: string | undefined, clientIp: string | undefined): PrudentApi {
  return createPrudentApi(
    createPrudentClient({
      baseUrl: env.PRUDENT_API_URL,
      timeoutMs: 10_000,
      getAccessToken: () => token,
      ...(env.PORTAL_KEY ? { portalKey: env.PORTAL_KEY, getClientIp: () => clientIp } : {}),
    }),
  );
}
