import { Controller, Get, HttpStatus, Inject, Res } from '@nestjs/common';
import { ApiOkResponse, ApiServiceUnavailableResponse, ApiTags } from '@nestjs/swagger';
import type { DependencyCheck, HealthStatus } from '@ark-prudent/contracts';
import type { DatabaseClient } from '@ark-prudent/database';
import type { Response } from 'express';
import { DATABASE } from '../infrastructure/database.module';
import { RawResponse } from '../infrastructure/response-envelope';
import { Public } from '../modules/identity/presentation/http/decorators/public.decorator';

const SERVICE = 'prudent-platform';
const VERSION = process.env.npm_package_version ?? '0.1.0';

/** Read by orchestrators with their own contract, so these bodies are NOT enveloped (ADR-024). */
@ApiTags('health')
@RawResponse()
@Controller('health')
export class HealthController {
  constructor(@Inject(DATABASE) private readonly db: DatabaseClient) {}

  /** Liveness: the process is up and serving. Never touches dependencies, so a DB outage does not get the pod killed. */
  @Public()
  @Get('live')
  @ApiOkResponse({ description: 'Process is alive' })
  live(): HealthStatus {
    return { status: 'ok', service: SERVICE, version: VERSION, time: new Date().toISOString(), checks: {} };
  }

  /** Readiness: the instance can serve traffic, i.e. it can reach PostgreSQL. 503 otherwise. */
  @Public()
  @Get('ready')
  @ApiOkResponse({ description: 'Ready to serve traffic' })
  @ApiServiceUnavailableResponse({ description: 'A dependency is unavailable' })
  async ready(@Res({ passthrough: true }) res: Response): Promise<HealthStatus> {
    const database = await this.checkDatabase();
    const ok = database.status === 'up';
    if (!ok) res.status(HttpStatus.SERVICE_UNAVAILABLE);
    return {
      status: ok ? 'ok' : 'unavailable',
      service: SERVICE,
      version: VERSION,
      time: new Date().toISOString(),
      checks: { database },
    };
  }

  private async checkDatabase(): Promise<DependencyCheck> {
    const started = performance.now();
    try {
      await Promise.race([
        this.db.$queryRaw`SELECT 1`,
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 2_000).unref()),
      ]);
      return { status: 'up', latencyMs: Math.round(performance.now() - started) };
    } catch (e) {
      return {
        status: 'down',
        reason: e instanceof Error && e.message === 'timeout' ? 'timeout' : 'unreachable',
      };
    }
  }
}
