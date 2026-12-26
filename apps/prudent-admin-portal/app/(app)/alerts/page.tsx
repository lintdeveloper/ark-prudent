import { AlertsScreen } from '@ark-prudent/portal-kit/screens';
import { PORTAL } from '../../../lib/portal';
import * as actions from '../../actions';

export const metadata = { title: 'Alerts' };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default function Page({ searchParams }: Props) {
  return <AlertsScreen portal={PORTAL} searchParams={searchParams} actions={actions} />;
}
