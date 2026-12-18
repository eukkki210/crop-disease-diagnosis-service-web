import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { join } from 'path';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  app.enableCors({
    origin: process.env.CORS_ORIGIN ?? 'http://localhost:3000',
  });

  const express = require('express');
  app.use(express.static(join(__dirname, '..', '..', 'client/build')));

  await app.listen(process.env.PORT ?? 3000);
}
bootstrap();
