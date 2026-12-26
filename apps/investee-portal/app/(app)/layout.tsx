import { MemberShell, type PortalNav } from '@ark-prudent/portal-kit/shell';
import {
  IconAlerts,
  IconDashboard,
  IconLightbulb,
  IconMilestones,
  IconOrganizations,
  IconReports,
  IconTransactions,
} from '@ark-prudent/ui';
import type { ReactNode } from 'react';
import { PORTAL } from '../../lib/portal';

export const dynamic = 'force-dynamic';

const NAV: PortalNav = [
  { items: [{ href: '/', label: 'Overview', icon: IconDashboard }] },
  {
    label: 'Your financing',
    items: [
      { href: '/transactions', label: 'Transactions', icon: IconTransactions },
      { href: '/reports', label: 'Reports', icon: IconReports },
      { href: '/alerts', label: 'Alerts', icon: IconAlerts },
      { href: '/recommendations', label: 'Recommendations', icon: IconLightbulb },
      { href: '/milestones', label: 'Milestones', icon: IconMilestones },
    ],
  },
  { label: 'Account', items: [{ href: '/organization', label: 'Organisation', icon: IconOrganizations }] },
];

export default function SignedInLayout({ children }: { children: ReactNode }) {
  return (
    <MemberShell portal={PORTAL} nav={NAV}>
      {children}
    </MemberShell>
  );
}
