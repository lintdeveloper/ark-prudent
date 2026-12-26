import { EditOrganizationScreen } from '@ark-prudent/portal-kit/screens';
import * as actions from '../../../../actions';

export const metadata = { title: 'Edit organisation' };

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default function Page({ params, searchParams }: Props) {
  return <EditOrganizationScreen params={params} searchParams={searchParams} actions={actions} />;
}
