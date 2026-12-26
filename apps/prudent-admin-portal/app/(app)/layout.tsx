import { MemberShell, type PortalNav } from '@ark-prudent/portal-kit/shell';
import {
  IconActivity,
  IconAlerts,
  IconCoins,
  IconDashboard,
  IconLightbulb,
  IconMilestones,
  IconOrganizations,
  IconReports,
  IconShield,
  IconTransactions,
  IconUsers,
} from '@ark-prudent/ui';
import type { ReactNode } from 'react';
import { PORTAL } from '../../lib/portal';

export const dynamic = 'force-dynamic';

const NAV: PortalNav = [
  { items: [{ href: '/', label: 'Dashboard', icon: IconDashboard }] },
  {
    label: 'Monitoring',
    items: [
      { href: '/transactions', label: 'Transactions', icon: IconTransactions },
      { href: '/reports', label: 'Reports', icon: IconReports },
      { href: '/alerts', label: 'Alerts', icon: IconAlerts },
      { href: '/recommendations', label: 'Recommendations', icon: IconLightbulb },
      { href: '/milestones', label: 'Milestones', icon: IconMilestones },
      { href: '/market', label: 'Market', icon: IconCoins },
    ],
  },
  {
    label: 'Directory',
    items: [
      { href: '/organizations', label: 'Organisations', icon: IconOrganizations },
      { href: '/team', label: 'Team', icon: IconUsers },
      { href: '/activity', label: 'Activity', icon: IconActivity },
      { href: '/audit', label: 'Audit trail', icon: IconShield },
    ],
  },
];

export default function SignedInLayout({ children }: { children: ReactNode }) {
  return (
    <MemberShell portal={PORTAL} nav={NAV}>
      {children}
    </MemberShell>
  );
}
