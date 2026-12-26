import { RecommendationsScreen } from '@ark-prudent/portal-kit/screens';
import { PORTAL } from '../../../lib/portal';
import * as actions from '../../actions';

export const metadata = { title: 'Recommendations' };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default function Page({ searchParams }: Props) {
  return <RecommendationsScreen portal={PORTAL} searchParams={searchParams} actions={actions} />;
}
