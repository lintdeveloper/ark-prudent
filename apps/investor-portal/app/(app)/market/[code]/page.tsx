import { SeriesScreen } from '@ark-prudent/portal-kit/screens';
import { PORTAL } from '../../../../lib/portal';

export const metadata = { title: 'Price series' };

type Props = {
  params: Promise<{ code: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default function Page({ params, searchParams }: Props) {
  return <SeriesScreen portal={PORTAL} params={params} searchParams={searchParams} />;
}
