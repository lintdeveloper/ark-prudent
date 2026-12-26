import { EditReportScreen } from '@ark-prudent/portal-kit/screens';
import * as actions from '../../../../actions';

export const metadata = { title: 'Edit report' };

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default function Page({ params, searchParams }: Props) {
  return <EditReportScreen params={params} searchParams={searchParams} actions={actions} />;
}
