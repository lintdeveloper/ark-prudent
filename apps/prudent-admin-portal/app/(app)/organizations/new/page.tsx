import { NewOrganizationScreen } from '@ark-prudent/portal-kit/screens';
import * as actions from '../../../actions';

export const metadata = { title: 'Record an organisation' };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default function Page({ searchParams }: Props) {
  return <NewOrganizationScreen searchParams={searchParams} actions={actions} />;
}
