import { ActivityScreen } from '@ark-prudent/portal-kit/screens';
import { PORTAL } from '../../../lib/portal';

export const metadata = { title: 'Activity' };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default function Page({ searchParams }: Props) {
  return <ActivityScreen portal={PORTAL} searchParams={searchParams} />;
}
