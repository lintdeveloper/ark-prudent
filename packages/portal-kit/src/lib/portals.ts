import type { OrganizationType } from '@ark-prudent/contracts';

/** The three portals. Each admits exactly one organisation type (ADR-018 §2). */
export const PORTALS = {
  admin: {
    service: 'prudent-admin-portal',
    name: 'Prudent Admin Portal',
    admits: 'prudent',
    audience: 'Prudent staff',
  },
  investor: {
    service: 'investor-portal',
    name: 'Investor Portal',
    admits: 'investor',
    audience: 'investors',
  },
  investee: {
    service: 'investee-portal',
    name: 'Investee Portal',
    admits: 'investee',
    audience: 'investees',
  },
} as const satisfies Record<
  string,
  { service: string; name: string; admits: OrganizationType; audience: string }
>;

export type PortalId = keyof typeof PORTALS;
