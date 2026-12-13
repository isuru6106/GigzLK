import 'reflect-metadata';
import { Controller, Get, Header, Inject, Module, ServiceUnavailableException } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Pool } from 'pg';
import { ContractCrossServiceModule, type CrossServiceOptions } from './cross-service-http.module';
import { ContractHttpModule } from './contract-http.module';
import type { ContractServiceAuthority } from './contracts';
import { checkSchema, migrationPlan } from './migrations';
import type { runtimeConfig } from './runtime-config';

const readiness = Symbol('ContractReadiness');

@Controller('health')
class HealthController {
  constructor(@Inject(readiness) private readonly check: () => Promise<void>, @Inject('CoreBusinessState') private readonly businessState: string) {}

  @Get('live')
  @Header('Cache-Control', 'no-store')
  live() { return { status: 'UP', service: 'contract' }; }

  @Get('ready')
  @Header('Cache-Control', 'no-store')
  async ready() {
    try { await this.check(); }
    catch { throw new ServiceUnavailableException({ status: 'DOWN', service: 'contract' }); }
    return { status: 'UP', service: 'contract', businessRoutes: this.businessState };
  }
}

@Module({})
class RuntimeModule {}

export type ContractRuntimeComposition = Readonly<{ assertCurrent(): void; create(pool: Pool): ContractServiceAuthority; crossService?(pool:Pool): CrossServiceOptions }>;
export async function createContractApp(config: ReturnType<typeof runtimeConfig>, composition?: ContractRuntimeComposition) {
  const plan = migrationPlan();
  const pool = new Pool(config.database);
  // Idle connection failures must not expose raw database errors or terminate liveness.
  pool.on('error', () => { console.error('Contract database connection unavailable.'); });
  let app;
  try {
    const enabled = config.businessProfile === 'REVIEWED_NON_PRODUCTION';
    const checkActivation = composition?.assertCurrent.bind(composition);
    const current = () => {
      if (!enabled || !composition) throw new ServiceUnavailableException({ code: 'CONTRACT_UNAVAILABLE' });
      const value: unknown = checkActivation!();
      if (value !== undefined) { if (typeof (value as { then?: unknown })?.then === 'function') void Promise.resolve(value).catch(() => {}); throw new ServiceUnavailableException({ code: 'CONTRACT_UNAVAILABLE' }); }
    };
    const authority = enabled ? (current(), composition!.create(pool)) : undefined;
    const requireOperation = authority?.requireOperation.bind(authority);
    app = await NestFactory.create({
      module: RuntimeModule,
      imports: [ContractCrossServiceModule.withOptions(pool,config.businessProfile,enabled?composition?.crossService?.(pool):undefined,current),ContractHttpModule.withOptions({ pool, authority: {
        requireDisclosure: authority?.requireDisclosure?.bind(authority),
        async requireOperation(proof, operation, resource) {
          if (enabled) { current(); await requireOperation!(proof, operation, resource); current(); return; }
          // No runtime service/resource grant exists until its policy is reviewed.
          throw new ServiceUnavailableException({ code: 'CONTRACT_UNAVAILABLE', message: 'Assignment authorization is not enabled' });
        },
      } })],
      controllers: [HealthController],
      providers: [
        { provide: readiness, useValue: async () => { if (enabled) current(); await checkSchema(pool, plan); if (enabled) current(); } },
        { provide: 'CoreBusinessState', useValue: enabled ? 'ENABLED' : 'DISABLED' },
        { provide: 'ContractPoolShutdown', useValue: { onApplicationShutdown: () => pool.end() } },
      ],
    }, { logger: false, abortOnError: false, rawBody: true });
    app.enableShutdownHooks();
    return app;
  } catch (error) {
    if (app) await app.close();
    else await pool.end();
    throw error;
  }
}
