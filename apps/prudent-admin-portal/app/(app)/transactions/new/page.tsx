import { NewTransactionScreen } from '@ark-prudent/portal-kit/screens';
import * as actions from '../../../actions';

export const metadata = { title: 'Open a transaction' };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default function Page({ searchParams }: Props) {
  return <NewTransactionScreen searchParams={searchParams} actions={actions} />;
}
