import 'dotenv/config';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

import { AppModule } from './app.module';
import { appConfig } from './config/env';
import { BufferLogger } from './logs/buffer.logger';

async function bootstrap() {
  // Log lines are kept in memory too, so the frontend logs page can read them.
  const logger = new BufferLogger();
  const app = await NestFactory.create(AppModule, { logger });

  const port = appConfig.port;

  app.enableCors();

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
    }),
  );

  const config = new DocumentBuilder()
    .setTitle('Crypto Volume API')
    .setDescription('Crypto market analysis and news API')
    .setVersion('1.0')
    .build();

  const document = SwaggerModule.createDocument(app, config);

  SwaggerModule.setup('api', app, document);

  await app.listen(port, '0.0.0.0');
  logger.log(
    `Application is running on: http://localhost:${port} (docs: /api)`,
    'Bootstrap',
  );
}

bootstrap();
