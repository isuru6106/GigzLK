import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database.service';
import { admissionUnavailable } from '../sessions/auth-admission-lock';
import { RecoveryRuntimeConfig } from './recovery-config';
import { createRecoveryDriverExecutor } from './recovery-driver';
import type { RecoveryCancellationAttachment } from './recovery-runtime.service';

type DriverOptions = Parameters<typeof createRecoveryDriverExecutor>[0];
export type RecoveryDomainBinding = Readonly<
  Pick<
    DriverOptions,
    'lifecycle' | 'executionBudget' | 'afterCommit' | 'receipt'
  >
>;

// Explicit server-side composition only. No environment switch, controller or
// AppModule provider installs this factory's result into normal runtime calls.
// Independent owner authority/tickets must come from the reviewed composition;
// the Auth database must never synthesize its own restore permission.
@Injectable()
export class RecoveryDomainAttachmentFactory {
  readonly domainAttachmentReady = false;

  constructor(
    private readonly database: DatabaseService,
    private readonly settings: RecoveryRuntimeConfig,
  ) {}

  create(
    options: Readonly<{
      expectedRole: string;
      expectedDatabase: string;
      bind: (
        ...args: Parameters<RecoveryCancellationAttachment['bind']>
      ) => RecoveryDomainBinding;
    }>,
  ): RecoveryCancellationAttachment {
    const config = this.settings.value;
    if (!config || typeof options?.bind !== 'function')
      throw admissionUnavailable();
    const { expectedRole, expectedDatabase, bind } = options;
    // Capture trusted dependencies once; no caller can substitute a different
    // pool or config through the HTTP body or mutable per-request context.
    const pool = this.database.pool;
    return Object.freeze({
      bind(authorization, receiverDeadline) {
        const binding = bind(authorization, receiverDeadline);
        return createRecoveryDriverExecutor({
          pool,
          expectedRole,
          expectedDatabase,
          config,
          lifecycle: binding.lifecycle,
          executionBudget: binding.executionBudget,
          afterCommit: binding.afterCommit,
          receipt: binding.receipt,
          receiverDeadline,
        });
      },
    });
  }
}
