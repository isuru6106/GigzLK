import {
  createVerificationRegistration,
  type VerificationRegistrationBindings,
} from './verification-registration';
import type { Phase3ModuleBindings } from './phase3.module';
import { phase3Config, type Phase3Config } from './phase3-config';
import {
  PayloadAuthorityService,
  type PayloadKeyRegistration,
} from './payload-authority.service';
import { LocalRestoreControl, type LocalControlOptions } from './local-control';
import {
  createLocalResetWorker,
  type LocalResetWorkerOptions,
} from './local-reset-worker';
import {
  createPhase3ResetRecord,
  type Phase3ResetRecordBindings,
} from './phase3-reset-record';
import type { Phase3AuthComposition } from './phase3-auth-ports';
export type LocalPhase3HostOptions = Readonly<{
  auth: Omit<
    Phase3AuthComposition,
    'config' | 'payloadAuthority' | 'recordReset'
  >;
  verification: VerificationRegistrationBindings;
  control: LocalControlOptions;
  registrations: readonly PayloadKeyRegistration[];
  recordReset: Omit<Phase3ResetRecordBindings, 'database' | 'authority'>;
  worker?: Omit<LocalResetWorkerOptions, 'database' | 'config' | 'control'>;
}>;
// Explicit host entry point. Not imported into AppModule and no implicit env keys,
// owner connection, test signer, control-row provisioning or transport fallback.
export function createLocalPhase3Bindings(
  options: LocalPhase3HostOptions,
  config: Phase3Config = phase3Config(),
): Phase3ModuleBindings {
  if (
    !config.enabled ||
    !['test', 'development'].includes(process.env.NODE_ENV ?? '') ||
    config.origin !== 'https://localhost:18444'
  )
    throw Error('Local Auth opt-in required');
  const control = new LocalRestoreControl(options.control);
  control.assertRestoreCurrent(control.epoch);
  const authority = new PayloadAuthorityService(
    options.auth.database,
    config,
    options.registrations,
    control.epoch,
    control.assertRestoreCurrent,
  );
  const recordReset = createPhase3ResetRecord({
    ...options.recordReset,
    database: options.auth.database,
    authority,
  });
  const worker = config.workerEnabled
    ? createLocalResetWorker({
        ...requiredWorker(options),
        database: options.auth.database,
        config,
        control,
      }).worker
    : undefined;
  return Object.freeze({
    auth: Object.freeze({
      ...options.auth,
      config,
      payloadAuthority: authority,
      registerDelivery: createVerificationRegistration(
        options.auth.database,
        authority,
        options.verification,
      ),
      recordReset,
    }),
    worker,
  });
}
function requiredWorker(o: LocalPhase3HostOptions) {
  if (!o.worker) throw Error('Independent worker bindings required');
  return o.worker;
}
