import { MilestonesScreen } from '@ark-prudent/portal-kit/screens';
import { PORTAL } from '../../../lib/portal';

export const metadata = { title: 'Milestones' };

export default function Page() {
  return <MilestonesScreen portal={PORTAL} />;
}
