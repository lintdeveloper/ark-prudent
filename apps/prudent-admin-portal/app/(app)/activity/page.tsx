import { ActivityScreen } from '@ark-prudent/portal-kit';
import { PORTAL } from '../../../lib/portal';

export const metadata = { title: 'Activity' };

export default function Page() {
  return <ActivityScreen portal={PORTAL} />;
}
