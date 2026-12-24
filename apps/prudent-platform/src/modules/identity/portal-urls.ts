import type { OrganizationKind } from '@ark-prudent/contracts';
import type { PlatformConfig } from '../../config/config';

/**
 * Each person signs in at the portal for their organization's kind, so their emailed links point
 * there. Built from configuration only, never from a request's Host header (OWASP, Forgot Password).
 */
export function portalUrlFor(config: PlatformConfig, kind: OrganizationKind): string {
  const base =
    kind === 'PRUDENT'
      ? config.PORTAL_URL_ADMIN
      : kind === 'INVESTOR'
        ? config.PORTAL_URL_INVESTOR
        : config.PORTAL_URL_INVESTEE;
  return base.replace(/\/+$/, '');
}
