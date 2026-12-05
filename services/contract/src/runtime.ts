import 'reflect-metadata';
import { Controller, Get, Header, Inject, Module, ServiceUnavailableException } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Pool } from 'pg';
import { ContractHttpModule } from './contract-http.module';
import { checkSchema, migrationPlan } from './migrations';
import type { runtimeConfig } from './runtime-config';

const readiness = Symbol('ContractReadiness');

@Controller('health')
class HealthController {
  constructor(@Inject(readiness) private readonly check: () => Promise<void>) {}

  @Get('live')
  @Header('Cache-Control', 'no-store')
  live() { return { status: 'UP', service: 'contract' }; }

  @Get('ready')
  @Header('Cache-Control', 'no-store')
  async ready() {
    try { await this.check(); }
    catch { throw new ServiceUnavailableException({ status: 'DOWN', service: 'contract' }); }
    return { status: 'UP', service: 'contract', businessRoutes: 'DISABLED' };
  }
}

@Module({})
class RuntimeModule {}

export async function createContractApp(config: ReturnType<typeof runtimeConfig>) {
  const plan = migrationPlan();
  const pool = new Pool(config.database);
  // Idle connection failures must not expose raw database errors or terminate liveness.
  pool.on('error', () => { console.error('Contract database connection unavailable.'); });
  let app;
  try {
    app = await NestFactory.create({
      module: RuntimeModule,
      imports: [ContractHttpModule.withOptions({ pool, authority: {
        async requireOperation() {
          // No runtime service/resource grant exists until its policy is reviewed.
          throw new ServiceUnavailableException({ code: 'CONTRACT_UNAVAILABLE', message: 'Assignment authorization is not enabled' });
        },
      } })],
      controllers: [HealthController],
      providers: [
        { provide: readiness, useValue: () => checkSchema(pool, plan) },
        { provide: 'ContractPoolShutdown', useValue: { onApplicationShutdown: () => pool.end() } },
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
