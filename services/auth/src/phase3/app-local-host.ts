import type { Provider, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { isAbsolute } from 'node:path';
import { createRequire } from 'node:module';
import { DatabaseService } from '../database.service';
import { AssertionAdmissionService } from '../service-auth/assertion-admission.service';
import { CredentialsService } from '../credentials/credentials.service';
import { AccessSigningKeyService } from '../access-tokens/access-signing-key.service';
import { EmailVerificationService } from '../email-verification/email-verification.service';
import { phase3Config, type Phase3Config } from './phase3-config';
import {
  createLocalPhase3Bindings,
  type LocalPhase3HostOptions,
} from './local-host';
import {
  Phase3AuthModule,
  PHASE3_AUTH_PORTS,
  type Phase3ModuleBindings,
} from './phase3.module';
import { LocalRestoreControl } from './local-control';
import { lockAdmissionControl } from '../sessions/auth-admission-lock';
export const LOCAL_PHASE3_ATTACHMENT = Symbol('LOCAL_PHASE3_ATTACHMENT');
export type LocalHostContext = Readonly<{
  database: DatabaseService;
  admission: AssertionAdmissionService;
  credentials: CredentialsService;
  keys: AccessSigningKeyService;
  emailVerification: EmailVerificationService;
  config: Phase3Config;
}>;
export type LocalHostFactory = (
  context: LocalHostContext,
) => Promise<LocalPhase3HostOptions> | LocalPhase3HostOptions;
export async function attachLocalAuth(
  context: LocalHostContext,
  factory: LocalHostFactory,
) {
  const options = await factory(Object.freeze({ ...context }));
  if (
    options.auth.database !== context.database ||
    options.auth.admission !== context.admission ||
    options.auth.credentials !== context.credentials ||
    options.auth.keys !== context.keys ||
    options.auth.emailVerification !== context.emailVerification
  )
    throw Error('Shared native Auth dependencies required');
  const rows = await context.database.client.$queryRaw<
    { role: string; privileged: boolean }[]
  >`SELECT current_user AS role, (rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolreplication OR NOT rolcanlogin OR current_user<>session_user OR EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND pg_has_role(current_user,c.relowner,'USAGE')) OR has_schema_privilege(current_user,'public','CREATE')) AS privileged FROM pg_roles WHERE rolname=current_user`;
  if (
    rows.length !== 1 ||
    rows[0].role !== 'local_e2e_auth_runtime' ||
    rows[0].privileged
  )
    throw Error('Restricted local Auth LOGIN required');
  const control = new LocalRestoreControl(options.control);
  await context.database.client.$transaction(async (tx) => {
    await lockAdmissionControl(tx);
    await control.requireApplicationControl(tx);
  });
  const bindings = createLocalPhase3Bindings(options, context.config);
  const definition = Phase3AuthModule.forRoot(bindings, context.config);
  const ports = (definition.providers![0] as { useValue: unknown }).useValue;
  return Object.freeze({ bindings, ports });
}
// This is trusted operator code, never a request-selected module or credential.
// No default factory/keys/grants are installed. Production cannot reach this loader.
export function localAuthProviders(
  config: Phase3Config = phase3Config(),
): Provider[] {
  if (!config.enabled) return [];
  const file = process.env.AUTH_PHASE3_HOST_MODULE;
  if (!file || !isAbsolute(file) || !file.endsWith('.js'))
    throw Error('Explicit absolute local Auth host module required');
  return [
    {
      provide: LOCAL_PHASE3_ATTACHMENT,
      inject: [
        DatabaseService,
        AssertionAdmissionService,
        CredentialsService,
        AccessSigningKeyService,
        EmailVerificationService,
      ],
      useFactory: async (
        database: DatabaseService,
        admission: AssertionAdmissionService,
        credentials: CredentialsService,
        keys: AccessSigningKeyService,
        emailVerification: EmailVerificationService,
      ) => {
        const loaded: unknown = createRequire(__filename)(file);
        const factory = (
          loaded as { createLocalAuthOptions?: LocalHostFactory }
        )?.createLocalAuthOptions;
        if (typeof factory !== 'function')
          throw Error('createLocalAuthOptions export required');
        return attachLocalAuth(
          { database, admission, credentials, keys, emailVerification, config },
          factory,
        );
      },
    },
    {
      provide: PHASE3_AUTH_PORTS,
      inject: [LOCAL_PHASE3_ATTACHMENT],
      useFactory: (attachment: { ports: unknown }) => attachment.ports,
    },
    {
      provide: LocalAuthWorkerLifecycle,
      inject: [LOCAL_PHASE3_ATTACHMENT],
      useFactory: (a: { bindings: Phase3ModuleBindings }) =>
        new LocalAuthWorkerLifecycle(a.bindings),
    },
  ];
}
class LocalAuthWorkerLifecycle implements OnModuleInit, OnModuleDestroy {
  constructor(private readonly bindings: Phase3ModuleBindings) {}
  onModuleInit() {
    this.bindings.worker?.onModuleInit();
  }
  async onModuleDestroy() {
    await this.bindings.worker?.onModuleDestroy();
  }
}
