import { TransactionsScreen } from '@ark-prudent/portal-kit';
import { PORTAL } from '../../../lib/portal';

export const metadata = { title: 'Transactions' };

export default function Page() {
  return <TransactionsScreen portal={PORTAL} />;
}
