import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { type Telemetry, exitGracefully } from '@ark-prudent/telemetry';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';
import { loadPlatformConfig } from './config/config';
import { securityHeaders } from './infrastructure/security-headers';

/** Loaded by main.ts once telemetry has started; see there. */
export async function bootstrap(telemetry: Telemetry): Promise<void> {
  const config = loadPlatformConfig();

  const app = await NestFactory.create<NestExpressApplication>(AppModule.forRoot(config), {
    bufferLogs: true,
    // Bodies are read per route, with each route's own limit, by RequestBodyInterceptor (ARK-39).
    bodyParser: false,
  });
  app.useLogger(app.get(Logger));
  // 25 s to drain, then up to FLUSH_TIMEOUT_MS to flush telemetry (single-host stop_grace_period: 35 s).
  exitGracefully(app, telemetry, 25_000);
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
