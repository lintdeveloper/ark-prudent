import { TransactionsScreen } from '@ark-prudent/portal-kit/screens';
import { PORTAL } from '../../../lib/portal';

export const metadata = { title: 'Transactions' };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default function Page({ searchParams }: Props) {
  return <TransactionsScreen portal={PORTAL} searchParams={searchParams} />;
}
