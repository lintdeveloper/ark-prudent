import { AdminOverview } from '@ark-prudent/portal-kit/screens';

export const metadata = { title: 'Dashboard' };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default function Page({ searchParams }: Props) {
  return <AdminOverview searchParams={searchParams} />;
}
