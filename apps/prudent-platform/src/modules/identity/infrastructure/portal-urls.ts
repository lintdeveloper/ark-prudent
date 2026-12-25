import type { OrganizationType } from '@ark-prudent/contracts';
import type { PlatformConfig } from '../../../config/config';

/**
 * Each person signs in at the portal for their organization's type, so their emailed links point
 * there. Built from configuration only, never from a request's Host header (OWASP, Forgot Password).
 */
export function portalUrlFor(config: PlatformConfig, type: OrganizationType): string {
  const base =
    type === 'prudent'
      ? config.PORTAL_URL_ADMIN
      : type === 'investor'
        ? config.PORTAL_URL_INVESTOR
        : config.PORTAL_URL_INVESTEE;
  return base.replace(/\/+$/, '');
}
