import { NewReportScreen } from '@ark-prudent/portal-kit/screens';
import * as actions from '../../../actions';

export const metadata = { title: 'New report' };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default function Page({ searchParams }: Props) {
  return <NewReportScreen searchParams={searchParams} actions={actions} />;
}
