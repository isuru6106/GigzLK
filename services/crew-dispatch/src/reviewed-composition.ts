import { ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { HttpAuthority } from './http-boundary';
import { CrewAuthority } from './staffing';
import { reviewedGate } from './runtime-boundary';

// Only existing read ports. An accepting identity/eligibility implementation
// still needs reviewed inbound grants/session contracts, not Operations lookup grants.
export function createReviewedCrewComposition(env: NodeJS.ProcessEnv, ports: {
  http: HttpAuthority; authority: CrewAuthority; assertCurrent(): void;
}) {
  const current = reviewedGate(env, ports?.assertCurrent?.bind(ports));
  if (typeof ports?.http?.authenticate !== 'function' || typeof ports?.authority?.resolve !== 'function' ||
      typeof ports?.authority?.require !== 'function') throw new Error('Complete read attachment required');
  const authenticate = ports.http.authenticate.bind(ports.http),
    resolve = ports.authority.resolve.bind(ports.authority), requireRead = ports.authority.require.bind(ports.authority);
  const proofs = new WeakMap<object, unknown>();
  const identities = new WeakMap<object, Readonly<{ callerScope: string; accountId: string }>>();
  const original = (proof: unknown) => {
    current();
    if (!proof || typeof proof !== 'object' || !proofs.has(proof))
      throw new ServiceUnavailableException('Invocation authority unavailable');
    return proofs.get(proof);
  };
  const reads = new Set(['READ_CREW', 'DISCLOSE_CREW', 'READ', 'DISCLOSE', 'READ_BATCH_PROGRESS', 'DISCLOSE_BATCH_PROGRESS', 'DISCLOSE_ASSIGNMENT']);
  current();
  return Object.freeze({
    assertCurrent: current,
    http: Object.freeze({ async authenticate(request: unknown) {
      current(); const source = await authenticate(request); current();
      if (!source || !['object', 'symbol'].includes(typeof source) ||
          (typeof source === 'object' && !Object.isFrozen(source)))
        throw new ServiceUnavailableException('Immutable invocation authority unavailable');
      const proof = Object.freeze({}); proofs.set(proof, source); return proof;
    } }),
    authority: Object.freeze({
      async resolve(proof: unknown) {
        const result = Object.freeze({ ...await resolve(original(proof)) }); current();
        const key = proof as object, previous = identities.get(key);
        if (!result.callerScope || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(result.accountId) ||
            (previous && (previous.accountId !== result.accountId || previous.callerScope !== result.callerScope)))
          throw new ServiceUnavailableException('Crew identity changed');
        identities.set(key, result); return result;
      },
      async require(proof: unknown, action: string, resource: string, tx: PoolClient) {
        const source = original(proof);
        if (!reads.has(action)) throw new ForbiddenException('Crew mutation attachment unavailable');
        const result: unknown = await requireRead(source, action, resource, tx);
        if (result !== undefined) throw new ServiceUnavailableException('Authority result invalid');
        current();
      },
    }),
  });
}
export type ReviewedCrewComposition = ReturnType<typeof createReviewedCrewComposition>;
