import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { type Telemetry, exitGracefully } from '@ark-prudent/telemetry';
import { Logger } from 'nestjs-pino';
import { loadWorkerConfig } from './config';
import { WorkerModule } from './worker.module';

/**
 * A Nest APPLICATION CONTEXT, not an HTTP application: the worker shares DI, config validation
 * and logging conventions with the API, but exposes no port. Liveness is the heartbeat file.
 */
export async function bootstrap(telemetry: Telemetry): Promise<void> {
  const config = loadWorkerConfig();
  const app = await NestFactory.createApplicationContext(WorkerModule.forRoot(config), { bufferLogs: true });
  app.useLogger(app.get(Logger));
  await app.init();
  // SIGTERM/SIGINT -> onApplicationShutdown hooks -> drain, close pool, exit 0.
  // The drain's budget, then up to FLUSH_TIMEOUT_MS to flush telemetry (single-host stop_grace_period: 35 s).
  exitGracefully(app, telemetry, config.SHUTDOWN_GRACE_MS + 5_000);
}
