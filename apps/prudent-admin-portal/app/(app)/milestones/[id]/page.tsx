import { MilestoneScreen } from '@ark-prudent/portal-kit/screens';
import { PORTAL } from '../../../../lib/portal';
import * as actions from '../../../actions';

export const metadata = { title: 'Milestone' };

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default function Page({ params, searchParams }: Props) {
  return <MilestoneScreen portal={PORTAL} params={params} searchParams={searchParams} actions={actions} />;
}
