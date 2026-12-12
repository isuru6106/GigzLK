import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap() {
  const port = Number(process.env.PORT ?? 3010);
  const host = process.env.HOST ?? '127.0.0.1';

  if (!['127.0.0.1', '0.0.0.0'].includes(host)) {
    throw new Error('HOST must be 127.0.0.1 or 0.0.0.0');
  }

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be an integer between 1 and 65535');
  }

  const app = await NestFactory.create(AppModule, { rawBody: true });

  app.enableShutdownHooks();

  await app.listen(port, host);
}

void bootstrap();
