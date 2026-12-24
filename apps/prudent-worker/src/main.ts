import 'reflect-metadata';
import { config as loadDotenv } from 'dotenv';
import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import { loadWorkerConfig } from './config';
import { WorkerModule } from './worker.module';

/**
 * A Nest APPLICATION CONTEXT, not an HTTP application: the worker shares DI, config validation
 * and logging conventions with the API, but exposes no port. Liveness is the heartbeat file.
 */
async function bootstrap(): Promise<void> {
  loadDotenv({ quiet: true });
  const config = loadWorkerConfig();
  const app = await NestFactory.createApplicationContext(WorkerModule.forRoot(config), { bufferLogs: true });
  app.useLogger(app.get(Logger));
  await app.init();
  // SIGTERM/SIGINT -> onApplicationShutdown hooks -> drain, close pool, exit 0.
  exitGracefully(app, config.SHUTDOWN_GRACE_MS + 5_000);
}

/**
 * Graceful shutdown with an explicit exit code. Nest's enableShutdownHooks re-raises the signal
 * after the hooks run, so the process ends "killed by SIGTERM" rather than exiting 0; orchestrators
 * and tests then cannot tell a clean drain from a crash. app.close() runs the same hooks.
 */
function exitGracefully(app: { close(): Promise<void> }, graceMs: number): void {
  let closing = false;
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.on(signal, () => {
      if (closing) return;
      closing = true;
      setTimeout(() => {
        console.error(`shutdown exceeded ${graceMs}ms; forcing exit`);
        process.exit(1);
      }, graceMs).unref();
      app.close().then(
        () => process.exit(0),
        (error: unknown) => {
          console.error(error);
          process.exit(1);
        },
      );
    });
  }
}

bootstrap().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
