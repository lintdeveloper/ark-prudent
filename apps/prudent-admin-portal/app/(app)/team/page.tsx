import { TeamScreen } from '@ark-prudent/portal-kit/screens';
import * as actions from '../../actions';

export const metadata = { title: 'Team' };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default function Page({ searchParams }: Props) {
  return <TeamScreen searchParams={searchParams} actions={actions} />;
}
