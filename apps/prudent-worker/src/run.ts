import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { Telemetry } from '@ark-prudent/telemetry';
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
  exitGracefully(app, telemetry, config.SHUTDOWN_GRACE_MS + 5_000);
}

/**
 * Graceful shutdown with an explicit exit code. Nest's enableShutdownHooks re-raises the signal
 * after the hooks run, so the process ends "killed by SIGTERM" rather than exiting 0; orchestrators
 * and tests then cannot tell a clean drain from a crash. app.close() runs the same hooks. Buffered
 * telemetry is flushed after the drain (bounded, well inside the grace period).
 */
function exitGracefully(app: { close(): Promise<void> }, telemetry: Telemetry, graceMs: number): void {
  let closing = false;
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.on(signal, () => {
      if (closing) return;
      closing = true;
      setTimeout(() => {
        console.error(`shutdown exceeded ${graceMs}ms; forcing exit`);
        process.exit(1);
      }, graceMs).unref();
      app
        .close()
        .then(() => telemetry.shutdown())
        .then(
          () => process.exit(0),
          (error: unknown) => {
            console.error(error);
            process.exit(1);
          },
        );
    });
  }
}
