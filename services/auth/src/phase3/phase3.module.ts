import { Module, type DynamicModule } from '@nestjs/common';
import { phase3Config, type Phase3Config } from './phase3-config';
import {
  createPhase3AuthPorts,
  type Phase3AuthComposition,
} from './phase3-auth-ports';
import { Phase3ResetWorker } from './reset-worker';
export { createLocalPhase3Bindings } from './local-host';
export const PHASE3_AUTH_PORTS = Symbol('PHASE3_AUTH_PORTS');
export type Phase3ModuleBindings = Readonly<{
  auth: Phase3AuthComposition;
  worker?: Phase3ResetWorker;
}>;
@Module({})
export class Phase3AuthModule {
  static forRoot(
    bindings?: Phase3ModuleBindings,
    config: Phase3Config = phase3Config(),
  ): DynamicModule {
    if (!config.enabled) return { module: Phase3AuthModule };
    // A flag is never a substitute for caller registration, key custody, protected
    // restore authority, or independently reviewed Member1/3 host compositions.
    if (
      !['test', 'development'].includes(process.env.NODE_ENV ?? '') ||
      config.origin !== 'https://localhost:18444' ||
      !bindings ||
      bindings.auth.config !== config ||
      (config.workerEnabled && !bindings.worker)
    )
      throw Error('Explicit Phase3 authority/composition required');
    return {
      module: Phase3AuthModule,
      providers: [
        {
          provide: PHASE3_AUTH_PORTS,
          useValue: createPhase3AuthPorts(bindings.auth),
        },
        ...(config.workerEnabled
          ? [{ provide: Phase3ResetWorker, useValue: bindings.worker }]
          : []),
      ],
      exports: [
        PHASE3_AUTH_PORTS,
        ...(config.workerEnabled ? [Phase3ResetWorker] : []),
      ],
    };
  }
}
