import { AuditScreen } from '@ark-prudent/portal-kit/screens';

export const metadata = { title: 'Audit trail' };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default function Page({ searchParams }: Props) {
  return <AuditScreen searchParams={searchParams} />;
}
