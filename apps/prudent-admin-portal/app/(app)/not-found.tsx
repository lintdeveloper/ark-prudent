import { NotFoundScreen } from '@ark-prudent/portal-kit/screens';

export const metadata = { title: 'Not found' };

/** A record this member cannot see renders the same as one that does not exist (ADR-023, ADR-018). */
export default function NotFound() {
  return <NotFoundScreen />;
}
