import 'reflect-metadata';
import { Controller, Get, Header, Inject, Module, ServiceUnavailableException } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Pool } from 'pg';
import { UserHttpModule } from './user-http.module';
import { checkSchema, migrationPlan } from './migrations';
import type { runtimeConfig } from './runtime-config';

const readiness = Symbol('UserReadiness');

@Controller('health')
class HealthController {
  constructor(@Inject(readiness) private readonly check: () => Promise<void>) {}

  @Get('live')
  @Header('Cache-Control', 'no-store')
  live() { return { status: 'UP', service: 'user' }; }

  @Get('ready')
  @Header('Cache-Control', 'no-store')
  async ready() {
    try { await this.check(); }
    catch { throw new ServiceUnavailableException({ status: 'DOWN', service: 'user' }); }
    return { status: 'UP', service: 'user', businessRoutes: 'DISABLED' };
  }
}

@Module({})
class RuntimeModule {}

export async function createUserApp(config: ReturnType<typeof runtimeConfig>) {
  const plan = migrationPlan();
  const pool = new Pool(config.database);
  // Idle connection failures must not expose raw database errors or terminate liveness.
  pool.on('error', () => { console.error('User database connection unavailable.'); });
  let app;
  try {
    app = await NestFactory.create({
      module: RuntimeModule,
      imports: [UserHttpModule.withOptions({ pool, authority: {
        async authenticate() {
          throw new ServiceUnavailableException({ code: 'AUTH_UNAVAILABLE', message: 'User authentication is not enabled' });
        },
        async requireEligibilityRead() {
          throw new ServiceUnavailableException({ code: 'AUTH_UNAVAILABLE', message: 'Service authorization is not enabled' });
        },
      } })],
      controllers: [HealthController],
      providers: [
        { provide: readiness, useValue: () => checkSchema(pool, plan) },
        { provide: 'UserPoolShutdown', useValue: { onApplicationShutdown: () => pool.end() } },
      ],
    }, { logger: false, abortOnError: false });
    app.enableShutdownHooks();
    return app;
  } catch (error) {
    if (app) await app.close();
    else await pool.end();
    throw error;
  }
}
