import 'reflect-metadata';
import { AnonymousJobsModule } from './anonymous-jobs';
import { Controller, Get, Header, HttpException, Inject, Module, ServiceUnavailableException } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Pool } from 'pg';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { checkSchema, migrationPlan } from './migrations';
import type { runtimeConfig } from './runtime-config';
import { MarketplaceHttpModule } from './marketplace-http.module';
import { MarketplaceAccessVerifier, type VerifiedMarketplaceAccess } from './marketplace-access';

const readiness = Symbol('MarketplaceReadiness');

@Controller('health')
class HealthController {
  constructor(@Inject(readiness) private readonly check: () => Promise<void>, @Inject('CoreBusinessState') private readonly businessState: string) {}

  @Get('live')
  @Header('Cache-Control', 'no-store')
  live() { return { status: 'UP', service: 'marketplace' }; }

  @Get('ready')
  @Header('Cache-Control', 'no-store')
  async ready() {
    try { await this.check(); }
    catch { throw new ServiceUnavailableException({ status: 'DOWN', service: 'marketplace' }); }
    return { status: 'UP', service: 'marketplace', businessRoutes: this.businessState };
  }
}

@Module({})
class RuntimeModule {}

export type MarketplaceRuntimeComposition = Readonly<{
  assertCurrent(): void;
  checkDependencies?(): Promise<void>;
  create(pool: Pool): Omit<Parameters<typeof MarketplaceHttpModule.withOptions>[0], 'pool'> & {
    requireSession(principal: VerifiedMarketplaceAccess, accessToken: string): Promise<void>;
  };
}>;
export async function createMarketplaceApp(config: ReturnType<typeof runtimeConfig>, composition?: MarketplaceRuntimeComposition) {
  if (config.anonymousJobs && process.env.NODE_ENV === 'production') throw new Error('Anonymous job composition requires non-production runtime');
  const plan = migrationPlan();
  const pool = new Pool(config.database);
  // Idle connection failures must not expose raw database errors or terminate liveness.
  pool.on('error', () => { console.error('Marketplace database connection unavailable.'); });
  let app;
  try {
    const enabled = config.businessProfile === 'REVIEWED_NON_PRODUCTION';
    const checkActivation = composition?.assertCurrent.bind(composition);
    const current = () => {
      if (!enabled || !composition) throw new ServiceUnavailableException({ code: 'AUTH_UNAVAILABLE' });
      const result: unknown = checkActivation!();
      if (result !== undefined) {
        if (typeof (result as { then?: unknown })?.then === 'function') void Promise.resolve(result).catch(() => {});
        throw new ServiceUnavailableException({ code: 'AUTH_UNAVAILABLE' });
      }
    };
    const options = enabled ? (current(), composition!.create(pool)) : undefined;
    if (options && typeof options.requireSession !== 'function') throw new Error('Current Auth session authority required');
    const requireSession = options?.requireSession.bind(options);
    const access = options && new MarketplaceAccessVerifier(options.issuer, options.keys);
    const requireWrite = options?.writeAuthority.requireWrite.bind(options.writeAuthority);
    app = await NestFactory.create({
      module: RuntimeModule,
      imports: [...(config.anonymousJobs ? [AnonymousJobsModule.withPool(pool)] : []), ...(options ? [MarketplaceHttpModule.withOptions({ ...options, pool, writeAuthority: {
        async requireWrite(principal, operation, token) {
          current();
          const pinned = Object.freeze({ ...principal });
          await requireWrite!(pinned, operation, token); current();
          if (principal.accountId !== pinned.accountId || principal.sessionId !== pinned.sessionId ||
              principal.audience !== pinned.audience || principal.expiresAt !== pinned.expiresAt ||
              principal.authenticatedAt !== pinned.authenticatedAt) throw new ServiceUnavailableException({ code: 'AUTH_UNAVAILABLE' });
        },
      } })] : [])],
      controllers: [HealthController],
      providers: [
        { provide: readiness, useValue: async () => {
          if (enabled) current(); await checkSchema(pool, plan);
          if (enabled) {
            await composition?.checkDependencies?.(); current(); const row=(await pool.query('SELECT enabled,retained_record_limit,(SELECT count(*) FROM marketplace_event_outbox) AS retained FROM marketplace_event_control WHERE id=true')).rows[0];
            if(!row?.enabled || !row.retained_record_limit || BigInt(row.retained)>=BigInt(row.retained_record_limit)) throw new Error('Event custody unavailable');
          }
        } },
        { provide: 'CoreBusinessState', useValue: enabled ? 'ENABLED' : 'DISABLED' },
        { provide: 'MarketplacePoolShutdown', useValue: { onApplicationShutdown: () => pool.end() } },
      ],
    }, { logger: false, abortOnError: false });
    // Even discovery reads require independently current Auth state in the
    // explicitly reviewed composition, not just an unexpired JWT signature.
    if (enabled) app.use('/internal/v1/marketplace', (request: IncomingMessage, response: ServerResponse, next: () => void) => {
      void (async () => {
        current(); const values: string[] = [];
        for (let i=0;i<request.rawHeaders.length;i+=2) if(request.rawHeaders[i].toLowerCase()==='authorization') values.push(request.rawHeaders[i+1]);
        const principal = Object.freeze({ ...await access!.verifyAuthorization(values) });
        const token = values.length===1 ? values[0].slice(7) : '';
        await requireSession!(principal, token); current();
      })().then(next, error => {
        const status = error instanceof HttpException && [401,403].includes(error.getStatus()) ? error.getStatus() : 503;
        response.setHeader('Cache-Control','no-store');response.setHeader('Content-Type','application/json');
        response.statusCode=status;response.end(JSON.stringify({code:status===401?'SESSION_INVALID':status===403?'FORBIDDEN':'AUTH_UNAVAILABLE'}));
      });
    });
    // No business controllers are mounted in the normal, unconfigured runtime.
    if (!enabled) app.use('/internal/v1/marketplace', (_request: IncomingMessage, response: ServerResponse) => {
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
