import { InvestorOverview } from '@ark-prudent/portal-kit/screens';

export const metadata = { title: 'Overview' };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default function Page({ searchParams }: Props) {
  return <InvestorOverview searchParams={searchParams} />;
}
