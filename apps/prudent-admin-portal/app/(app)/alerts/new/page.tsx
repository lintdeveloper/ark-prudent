import { NewAlertScreen } from '@ark-prudent/portal-kit/screens';
import * as actions from '../../../actions';

export const metadata = { title: 'Raise an alert' };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default function Page({ searchParams }: Props) {
  return <NewAlertScreen searchParams={searchParams} actions={actions} />;
}
