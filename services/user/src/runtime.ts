import 'reflect-metadata';
import { Controller, Get, Header, Inject, Module, ServiceUnavailableException } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Pool } from 'pg';
import { UserHttpModule } from './user-http.module';
import type { UserHttpAuthority } from './user-http.module';
import { checkSchema, migrationPlan } from './migrations';
import type { runtimeConfig } from './runtime-config';

const readiness = Symbol('UserReadiness');

@Controller('health')
class HealthController {
  constructor(@Inject(readiness) private readonly check: () => Promise<void>, @Inject('CoreBusinessState') private readonly businessState: string) {}

  @Get('live')
  @Header('Cache-Control', 'no-store')
  live() { return { status: 'UP', service: 'user' }; }

  @Get('ready')
  @Header('Cache-Control', 'no-store')
  async ready() {
    try { await this.check(); }
    catch { throw new ServiceUnavailableException({ status: 'DOWN', service: 'user' }); }
    return { status: 'UP', service: 'user', businessRoutes: this.businessState };
  }
}

@Module({})
class RuntimeModule {}

export type UserRuntimeComposition = Readonly<{ assertCurrent(): void; create(pool: Pool): UserHttpAuthority }>;
export async function createUserApp(config: ReturnType<typeof runtimeConfig>, composition?: UserRuntimeComposition) {
  const plan = migrationPlan();
  const pool = new Pool(config.database);
  // Idle connection failures must not expose raw database errors or terminate liveness.
  pool.on('error', () => { console.error('User database connection unavailable.'); });
  let app;
  try {
    const enabled = config.businessProfile === 'REVIEWED_NON_PRODUCTION';
    const checkActivation = composition?.assertCurrent.bind(composition);
    const current = () => {
      if (!enabled || !composition) throw new ServiceUnavailableException({ code: 'AUTH_UNAVAILABLE' });
      const value: unknown = checkActivation!();
      if (value !== undefined) { if (typeof (value as { then?: unknown })?.then === 'function') void Promise.resolve(value).catch(() => {}); throw new ServiceUnavailableException({ code: 'AUTH_UNAVAILABLE' }); }
    };
    const authority = enabled ? (current(), composition!.create(pool)) : undefined;
    const authenticate = authority?.authenticate.bind(authority), eligibility = authority?.requireEligibilityRead.bind(authority);
    const scopedEligibility = authority?.withEligibilityAccount?.bind(authority);
    app = await NestFactory.create({
      module: RuntimeModule,
      imports: [UserHttpModule.withOptions({ pool, authority: {
        async authenticate(request) {
          if (enabled) { current(); const principal = Object.freeze({ ...await authenticate!(request) }); current(); return principal; }
          throw new ServiceUnavailableException({ code: 'AUTH_UNAVAILABLE', message: 'User authentication is not enabled' });
        },
        async requireEligibilityRead(request) {
          if (enabled) { current(); await eligibility!(request); current(); return; }
          throw new ServiceUnavailableException({ code: 'AUTH_UNAVAILABLE', message: 'Service authorization is not enabled' });
        },
        ...(scopedEligibility ? {
          async withEligibilityAccount<T>(request: import('node:http').IncomingMessage,
            accountId: string, read: () => Promise<T>): Promise<T> {
            current();
            const result = await scopedEligibility(request, accountId, read);
            current();
            return result;
          },
        } : {}),
      } })],
      controllers: [HealthController],
      providers: [
        { provide: readiness, useValue: async () => { if (enabled) current(); await checkSchema(pool, plan); if (enabled) current(); } },
        { provide: 'CoreBusinessState', useValue: enabled ? 'ENABLED' : 'DISABLED' },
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
