import { MarketScreen } from '@ark-prudent/portal-kit/screens';
import { PORTAL } from '../../../lib/portal';

export const metadata = { title: 'Market' };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default function Page({ searchParams }: Props) {
  return <MarketScreen portal={PORTAL} searchParams={searchParams} />;
}
