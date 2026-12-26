import { MilestonesScreen } from '@ark-prudent/portal-kit/screens';
import { PORTAL } from '../../../lib/portal';

export const metadata = { title: 'Milestones' };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default function Page({ searchParams }: Props) {
  return <MilestonesScreen portal={PORTAL} searchParams={searchParams} />;
}
