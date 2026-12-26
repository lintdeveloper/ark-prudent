import { OrganizationScreen } from '@ark-prudent/portal-kit/screens';

export const metadata = { title: 'Organisation' };

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default function Page({ params, searchParams }: Props) {
  return <OrganizationScreen portal="admin" params={params} searchParams={searchParams} />;
}
