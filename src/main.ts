import { Logger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const rawCorsOrigin = process.env.CORS_ORIGIN?.trim();
  const corsOrigin =
    rawCorsOrigin && rawCorsOrigin !== '*'
      ? rawCorsOrigin.split(',').map((o) => o.trim()).filter(Boolean)
      : true;
  app.enableCors({ origin: corsOrigin });
  const httpLogger = new Logger('HTTP');
  app.use((req: any, res: any, next: () => void) => {
    const start = Date.now();
    res.on('finish', () => {
      httpLogger.log(`${req.method} ${req.originalUrl} -> ${res.statusCode} (${Date.now() - start}ms)`);
    });
    next();
  });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
    }),
  );

  const swaggerConfig = new DocumentBuilder()
    .setTitle('European Football Data & Odds API')
    .setDescription(
      'NestJS + Supabase backend for Top 10 UEFA European match stats, betting market outcomes, normalized odds, team profiles, H2H, and weekly automated sync.',
    )
    .setVersion('1.0.0')
    .build();
  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('docs', app, document);

  const port = Number(process.env.PORT || 3000);
  await app.listen(port, '0.0.0.0');
  Logger.log(`NestJS Football API running on 0.0.0.0:${port} (Swagger UI at /docs)`, 'Bootstrap');
}

void bootstrap();
