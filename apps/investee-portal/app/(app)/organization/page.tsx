import { OrganizationScreen } from '@ark-prudent/portal-kit/screens';
import { PORTAL } from '../../../lib/portal';
import * as actions from '../../actions';

export const metadata = { title: 'Your organisation' };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default function Page({ searchParams }: Props) {
  return <OrganizationScreen portal={PORTAL} searchParams={searchParams} actions={actions} />;
}
