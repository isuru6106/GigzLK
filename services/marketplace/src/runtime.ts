import 'reflect-metadata';
import { Controller, Get, Header, Inject, Module, ServiceUnavailableException } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Pool } from 'pg';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { checkSchema, migrationPlan } from './migrations';
import type { runtimeConfig } from './runtime-config';

const readiness = Symbol('MarketplaceReadiness');

@Controller('health')
class HealthController {
  constructor(@Inject(readiness) private readonly check: () => Promise<void>) {}

  @Get('live')
  @Header('Cache-Control', 'no-store')
  live() { return { status: 'UP', service: 'marketplace' }; }

  @Get('ready')
  @Header('Cache-Control', 'no-store')
  async ready() {
    try { await this.check(); }
    catch { throw new ServiceUnavailableException({ status: 'DOWN', service: 'marketplace' }); }
    return { status: 'UP', service: 'marketplace', businessRoutes: 'DISABLED' };
  }
}

@Module({})
class RuntimeModule {}

export async function createMarketplaceApp(config: ReturnType<typeof runtimeConfig>) {
  const plan = migrationPlan();
  const pool = new Pool(config.database);
  // Idle connection failures must not expose raw database errors or terminate liveness.
  pool.on('error', () => { console.error('Marketplace database connection unavailable.'); });
  let app;
  try {
    app = await NestFactory.create({
      module: RuntimeModule,
      controllers: [HealthController],
      providers: [
        { provide: readiness, useValue: () => checkSchema(pool, plan) },
        { provide: 'MarketplacePoolShutdown', useValue: { onApplicationShutdown: () => pool.end() } },
      ],
    }, { logger: false, abortOnError: false });
    // No business controllers are mounted until live authority is reviewed.
    app.use('/internal/v1/marketplace', (_request: IncomingMessage, response: ServerResponse) => {
      response.setHeader('Cache-Control', 'no-store');
      response.setHeader('Content-Type', 'application/json');
      response.statusCode = 503;
      response.end(JSON.stringify({ code: 'AUTH_UNAVAILABLE', message: 'Marketplace authorization is not enabled' }));
    });
    app.enableShutdownHooks();
    return app;
  } catch (error) {
    if (app) await app.close();
    else await pool.end();
    throw error;
  }
}
