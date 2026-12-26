import { MemberShell, type PortalNav } from '@ark-prudent/portal-kit/shell';
import {
  IconActivity,
  IconAlerts,
  IconCoins,
  IconLightbulb,
  IconMilestones,
  IconPortfolio,
  IconReports,
  IconTransactions,
} from '@ark-prudent/ui';
import type { ReactNode } from 'react';
import { PORTAL } from '../../lib/portal';

export const dynamic = 'force-dynamic';

const NAV: PortalNav = [
  { items: [{ href: '/', label: 'Portfolio', icon: IconPortfolio }] },
  {
    label: 'Your book',
    items: [
      { href: '/transactions', label: 'Transactions', icon: IconTransactions },
      { href: '/reports', label: 'Reports', icon: IconReports },
      { href: '/alerts', label: 'Alerts', icon: IconAlerts },
      { href: '/recommendations', label: 'Recommendations', icon: IconLightbulb },
      { href: '/milestones', label: 'Milestones', icon: IconMilestones },
      { href: '/market', label: 'Market', icon: IconCoins },
      { href: '/activity', label: 'Activity', icon: IconActivity },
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
