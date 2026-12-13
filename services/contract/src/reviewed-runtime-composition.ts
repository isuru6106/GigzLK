import {
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import type { ContractRuntimeComposition } from './runtime';
import {
  OperationsAssignmentAuthority,
  type TrustedOperationsService,
} from './operations-assignment-authority';
export interface ReviewedAssignmentPolicy {
  assertCurrent(): void;
  assertReadAssignment(assignmentId: string): void;
}
function sync(check: () => unknown): void {
  const value = check();
  if (value !== undefined) {
    if (typeof (value as { then?: unknown })?.then === 'function')
      void Promise.resolve(value).catch(() => {});
    throw new ServiceUnavailableException({ code: 'CONTRACT_UNAVAILABLE' });
  }
}
// Native Operations lookup-only composition. No user, Payment or mutation grants.
export function createReviewedContractComposition(
  profile: 'REVIEWED_NON_PRODUCTION',
  registration: TrustedOperationsService,
  policy: ReviewedAssignmentPolicy,
): ContractRuntimeComposition {
  if (
    profile !== 'REVIEWED_NON_PRODUCTION' ||
    process.env.NODE_ENV === 'production' ||
    typeof policy?.assertCurrent !== 'function' ||
    typeof policy?.assertReadAssignment !== 'function'
  )
    throw Error(
      'Reviewed Contract configuration and independent policy required',
    );
  const current = policy.assertCurrent.bind(policy),
    read = policy.assertReadAssignment.bind(policy);
  const trusted = Object.freeze({
    ...registration,
    keys: new Map(registration.keys),
  });
  const assertCurrent = () => {
    if (process.env.NODE_ENV === 'production')
      throw new ServiceUnavailableException({ code: 'CONTRACT_UNAVAILABLE' });
    sync(current);
  };
  assertCurrent();
  const resource = (id: string) => {
    assertCurrent();
    sync(() => read(id));
  };
  return Object.freeze({
    assertCurrent,
    create(pool) {
      assertCurrent();
      const verifier = new OperationsAssignmentAuthority(
        pool,
        trusted,
        async (id) => {
          assertCurrent();
          try {
            sync(() => read(id));
            return true;
          } catch (error) {
            if (error instanceof ForbiddenException) return false;
            throw error;
          }
        },
      );
      // Request identity is consumed once; repeated disclosure checks do not replay admission.
      const admitted = new WeakMap<
        object,
        Readonly<{ resource: string; expiresAt: number }>
      >();
      return Object.freeze({
        async requireOperation(
          proof: unknown,
          operation: 'READ_ASSIGNMENT' | 'RECORD_ACCEPTANCE',
          id: string,
        ) {
          assertCurrent();
          if (!proof || typeof proof !== 'object' || admitted.has(proof))
            throw new ForbiddenException({ code: 'SERVICE_ACCESS_DENIED' });
          const request = proof as IncomingMessage;
          if (!Array.isArray(request.rawHeaders))
            throw new ForbiddenException({ code: 'SERVICE_ACCESS_DENIED' });
          const snapshot = Object.freeze({
            method: request.method,
            url: request.url,
            rawHeaders: Object.freeze([...request.rawHeaders]),
          });
          await verifier.requireOperation(snapshot, operation, id);
          resource(id);
          const index = snapshot.rawHeaders.findIndex(
            (v, i) => i % 2 === 0 && v.toLowerCase() === 'authorization',
          );
          const token = snapshot.rawHeaders[index + 1].slice(7);
          const claims = JSON.parse(
            Buffer.from(token.split('.')[1], 'base64url').toString('utf8'),
          ) as { exp: number };
          admitted.set(
            proof,
            Object.freeze({ resource: id, expiresAt: claims.exp * 1000 }),
          );
        },
        requireDisclosure(proof: unknown, id: string) {
          const evidence =
            proof && typeof proof === 'object'
              ? admitted.get(proof)
              : undefined;
          if (
            !evidence ||
            evidence.resource !== id ||
            Date.now() >= evidence.expiresAt
          )
            throw new ForbiddenException({ code: 'SERVICE_ACCESS_DENIED' });
          resource(id);
        },
      });
    },
  });
}
