import { createPrudentClient } from '@ark-prudent/api-client';
import type { HealthStatus } from '@ark-prudent/contracts';
import { Card, PortalShell, StatusPill } from '@ark-prudent/ui';
import { portalEnv } from '../lib/env';

// Rendered per request: the build must not need a running API, and env is read at runtime.
export const dynamic = 'force-dynamic';

async function platformStatus(apiUrl: string): Promise<HealthStatus | undefined> {
  try {
    return await createPrudentClient({ baseUrl: apiUrl, timeoutMs: 2000 }).health();
  } catch {
    return undefined;
  }
}

export default async function HomePage() {
  const env = portalEnv();
  const status = await platformStatus(env.PRUDENT_API_URL);
  return (
    <PortalShell portalName="Prudent Admin Portal" environment={env.APP_ENV}>
      <Card title="Platform connectivity">
        <p style={{ margin: '0 0 8px' }}>
          prudent-platform: <StatusPill status={status ? status.status : 'unknown'} />
        </p>
        {status?.checks.database ? (
          <p style={{ margin: 0, color: '#57606a', fontSize: 13 }}>
            Database: {status.checks.database.status}
          </p>
        ) : null}
      </Card>
      <Card title="Foundation build">
        <p style={{ margin: 0 }}>
          This portal is an engineering foundation. No product screens are implemented yet.
        </p>
      </Card>
    </PortalShell>
  );
}
