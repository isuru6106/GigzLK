import {
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  NotificationServiceAuth,
  type NotificationOperation,
} from './notification-service-auth';

export type NotificationAdmission = Readonly<{
  callerId: string;
  registrationRevision: string;
  expiresAt: number;
}>;
export interface NotificationAdmissionPorts {
  // Must verify the registered service proof AND durably consume replay once.
  // Decoder-only claims, environment secrets and session-check grants do not suffice.
  admit(
    proof: string,
    operation: NotificationOperation,
    signal: AbortSignal,
  ): Promise<NotificationAdmission>;
  // Re-evaluate current registration/revocation and exact operation permission.
  current(
    admission: NotificationAdmission,
    operation: NotificationOperation,
    signal: AbortSignal,
  ): Promise<void>;
}
const operations: readonly NotificationOperation[] = [
  'SUBMIT_VERIFICATION',
  'SUBMIT_PASSWORD_RESET',
  'READ_NOTIFICATION',
  'CANCEL_NOTIFICATION',
];
export function phase3NotificationAuth(
  env: NodeJS.ProcessEnv,
  ports?: NotificationAdmissionPorts,
): NotificationServiceAuth {
  if (
    env.NOTIFICATION_ACCEPTING_COMPOSITION === undefined ||
    env.NOTIFICATION_ACCEPTING_COMPOSITION === 'false'
  )
    return new NotificationServiceAuth();
  const enabled = () =>
    env.NOTIFICATION_ACCEPTING_COMPOSITION === 'true' &&
    process.env.NODE_ENV !== 'production' &&
    ['test', 'development'].includes(env.NODE_ENV ?? '') &&
    env.NOTIFICATION_RUNTIME_PROFILE === 'REVIEWED_NON_PRODUCTION' &&
    env.NOTIFICATION_INTERNAL_API_ENABLED === 'true';
  if (
    !enabled() ||
    !ports ||
    typeof ports.admit !== 'function' ||
    typeof ports.current !== 'function'
  )
    throw Error('Notification accepting authority ports unavailable');
  const admit = ports.admit.bind(ports),
    current = ports.current.bind(ports);
  let inFlight = 0;
  return new (class extends NotificationServiceAuth {
    override async execute<T>(
      proof: string | undefined,
      operation: NotificationOperation,
      action: (callerId: string) => T | Promise<T>,
    ): Promise<T> {
      if (
        !enabled() ||
        !operations.includes(operation) ||
        typeof proof !== 'string' ||
        !/^Bearer [\x21-\x7e]{1,4096}$/.test(proof)
      )
        throw new ForbiddenException('Notification admission denied');
      if (inFlight >= 16)
        throw new ServiceUnavailableException(
          'Notification admission unavailable',
        );
      inFlight++;
      const deadline = performance.now() + 2000;
      const controller = new AbortController(),
        timer = setTimeout(() => controller.abort(), 2000);
      const check = () => {
        if (
          !enabled() ||
          controller.signal.aborted ||
          performance.now() >= deadline
        )
          throw new ServiceUnavailableException(
            'Notification admission unavailable',
          );
      };
      // The deadline rejects disclosure, but pending mutation retains its original
      // identity; no timeout implies rollback or permission for replacement work.
      const pending: Promise<unknown>[] = [];
      const bounded = <V>(work: Promise<V>) => {
        pending.push(work);
        return new Promise<V>((resolve, reject) => {
          const abort = () =>
            reject(
              new ServiceUnavailableException(
                'Notification admission unavailable',
              ),
            );
          if (controller.signal.aborted) {
            void work.catch(() => {});
            abort();
            return;
          }
          controller.signal.addEventListener('abort', abort, { once: true });
          work.then(
            (v) => {
              controller.signal.removeEventListener('abort', abort);
              resolve(v);
            },
            (error) => {
              controller.signal.removeEventListener('abort', abort);
              reject(
                error instanceof Error
                  ? error
                  : new ServiceUnavailableException(
                      'Notification admission unavailable',
                    ),
              );
            },
          );
        });
      };
      try {
        const value = await bounded(admit(proof, operation, controller.signal));
        check();
        const admission = Object.freeze({
          callerId: value?.callerId,
          registrationRevision: value?.registrationRevision,
          expiresAt: value?.expiresAt,
        });
        if (
          typeof admission.callerId !== 'string' ||
          !/^[\x21-\x7e]{1,100}$/.test(admission.callerId) ||
          typeof admission.registrationRevision !== 'string' ||
          !/^[\x21-\x7e]{1,100}$/.test(admission.registrationRevision) ||
          !Number.isSafeInteger(admission.expiresAt) ||
          admission.expiresAt <= Date.now()
        )
          throw new ForbiddenException('Notification admission denied');
        await bounded(current(admission, operation, controller.signal));
        check();
        if (admission.expiresAt <= Date.now())
          throw new ForbiddenException('Notification admission expired');
        const result = await bounded(
          Promise.resolve().then(() => {
            check();
            return action(admission.callerId);
          }),
        );
        await bounded(current(admission, operation, controller.signal));
        check();
        if (admission.expiresAt <= Date.now())
          throw new ForbiddenException('Notification admission expired');
        return result;
      } finally {
        clearTimeout(timer);
        controller.abort();
        void Promise.allSettled(pending).then(() => {
          inFlight--;
        });
      }
    }
  })();
}
