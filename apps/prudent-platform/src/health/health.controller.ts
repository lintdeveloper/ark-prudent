import { Controller, Get, HttpStatus, Inject, Res } from '@nestjs/common';
import { ApiOkResponse, ApiServiceUnavailableResponse, ApiTags } from '@nestjs/swagger';
import type { DependencyCheck, HealthStatus } from '@ark-prudent/contracts';
import {
  CONNECTION_SECURITY_SQL,
  type ConnectionSecurity,
  type DatabaseClient,
  connectionSecurityIssue,
  isDeployedEnvironment,
} from '@ark-prudent/database';
import type { Response } from 'express';
import type { Pool } from 'pg';
import { PLATFORM_CONFIG, type PlatformConfig } from '../config/config';
import { DATABASE } from '../infrastructure/database.module';
import { AUTH_POOL } from '../modules/identity/infrastructure/auth-access-policy';
import { RawResponse, ResponseMessage } from '../infrastructure/response-envelope';
import { Public } from '../modules/identity/presentation/http/decorators/public.decorator';

const SERVICE = 'prudent-platform';
const VERSION = process.env.npm_package_version ?? '0.1.0';

/** The liveness body: the process is up. It touches no dependency. */
export function liveness(): HealthStatus {
  return { status: 'ok', service: SERVICE, version: VERSION, time: new Date().toISOString(), checks: {} };
}

/**
 * The API's base URL, the address a person opens to see whether the API is up. Opening it answered
 * `404 {"status":false}`, which reads as an outage. It now answers in the API's own envelope,
 * `{ status: true, message, data }` (ADR-024), with the service, version and time. Like `/health/live`
 * it touches no dependency, so an anonymous visitor cannot make it query the database. Orchestrators
 * keep reading the raw `/health/live` and `/health/ready`.
 */
@ApiTags('health')
@Controller()
export class RootController {
  @Public()
  @Get()
  @ResponseMessage('Prudent Monitoring API is running.')
  @ApiOkResponse({
    description: 'The API is up: `{ status: true, message, data: { service, version, time } }`',
  })
  root(): { service: string; version: string; time: string } {
    const { service, version, time } = liveness();
    return { service, version, time };
  }
}

/** Read by orchestrators with their own contract, so these bodies are NOT enveloped (ADR-024). */
@ApiTags('health')
@RawResponse()
@Controller('health')
export class HealthController {
  constructor(
    @Inject(DATABASE) private readonly db: DatabaseClient,
    @Inject(AUTH_POOL) private readonly authPool: Pool,
    @Inject(PLATFORM_CONFIG) private readonly config: PlatformConfig,
  ) {}

  /** Liveness: the process is up and serving. Never touches dependencies, so a DB outage does not get the pod killed. */
  @Public()
  @Get('live')
  @ApiOkResponse({ description: 'Process is alive' })
  live(): HealthStatus {
    return liveness();
  }

  /**
   * Readiness: the instance can serve traffic. Both of its PostgreSQL connections answer (the API
   * role and the authentication role, ADR-036), and when deployed each is TLS 1.2+ as the server
   * reports it (ADR-037). 503 otherwise.
   */
  @Public()
  @Get('ready')
  @ApiOkResponse({ description: 'Ready to serve traffic' })
  @ApiServiceUnavailableResponse({ description: 'A dependency is unavailable' })
  async ready(@Res({ passthrough: true }) res: Response): Promise<HealthStatus> {
    const [database, authDatabase] = await Promise.all([
      this.check(async () => this.db.$queryRawUnsafe<unknown[]>(this.probe)),
      this.check(async () => (await this.authPool.query<Record<string, unknown>>(this.probe)).rows),
    ]);
    const ok = database.status === 'up' && authDatabase.status === 'up';
    if (!ok) res.status(HttpStatus.SERVICE_UNAVAILABLE);
    return {
      status: ok ? 'ok' : 'unavailable',
      service: SERVICE,
      version: VERSION,
      time: new Date().toISOString(),
      checks: { database, authDatabase },
    };
  }

  /** Deployed, the probe asks the server whether this connection is encrypted; elsewhere `SELECT 1`. */
  private get probe(): string {
    return isDeployedEnvironment(this.config.APP_ENV) ? CONNECTION_SECURITY_SQL : 'SELECT 1';
  }

  private async check(query: () => Promise<unknown[]>): Promise<DependencyCheck> {
    const started = performance.now();
    let rows: unknown[];
    try {
      rows = await Promise.race([
        query(),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), 2_000).unref()),
      ]);
    } catch (e) {
      return {
        status: 'down',
        reason: e instanceof Error && e.message === 'timeout' ? 'timeout' : 'unreachable',
      };
    }
    if (isDeployedEnvironment(this.config.APP_ENV)) {
      const row = rows[0] as { ssl?: boolean | null; version?: string | null } | undefined;
      const found: ConnectionSecurity = { ssl: row?.ssl === true, version: row?.version ?? null };
      if (connectionSecurityIssue(found)) return { status: 'down', reason: 'not_encrypted' };
    }
    return { status: 'up', latencyMs: Math.round(performance.now() - started) };
  }
}
