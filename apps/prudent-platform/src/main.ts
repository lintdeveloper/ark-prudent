import 'reflect-metadata';
import { config as loadDotenv } from 'dotenv';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';
import { loadPlatformConfig } from './config/config';
import { securityHeaders } from './infrastructure/security-headers';

async function bootstrap(): Promise<void> {
  // Local development only: a real environment injects variables; .env is never shipped.
  loadDotenv({ quiet: true });
  const config = loadPlatformConfig();

  const app = await NestFactory.create<NestExpressApplication>(AppModule.forRoot(config), {
    bufferLogs: true,
    // Bodies are read per route, with each route's own limit, by RequestBodyInterceptor (ARK-39).
    bodyParser: false,
  });
  app.useLogger(app.get(Logger));
  exitGracefully(app, 25_000);
  app.disable('x-powered-by');
  app.use(securityHeaders);
  app.enableCors({
    origin: config.CORS_ORIGINS,
    exposedHeaders: ['x-request-id', 'idempotent-replayed', 'retry-after'],
  });

  if (config.OPENAPI_ENABLED) {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .setTitle('ARK Prudent Platform API')
        .setDescription(
          'Prudent Monitoring API: transaction monitoring and portfolio intelligence. Foundation milestone.',
        )
        .setVersion('0.1.0')
        .addBearerAuth()
        .build(),
    );
    SwaggerModule.setup('docs', app, document, { jsonDocumentUrl: 'docs/openapi.json' });
  }

  await app.listen(config.PORT, '0.0.0.0');
  app.get(Logger).log(`prudent-platform listening on :${config.PORT} (${config.APP_ENV})`);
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
  // Config errors name the offending keys, never their values.
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
