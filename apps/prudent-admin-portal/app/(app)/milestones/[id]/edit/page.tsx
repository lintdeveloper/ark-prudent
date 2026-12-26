import { EditMilestoneScreen } from '@ark-prudent/portal-kit/screens';
import * as actions from '../../../../actions';

export const metadata = { title: 'Revise milestone' };

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default function Page({ params, searchParams }: Props) {
  return <EditMilestoneScreen params={params} searchParams={searchParams} actions={actions} />;
}
