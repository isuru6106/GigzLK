import { ServiceUnavailableException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { HttpAuthority } from './http-boundary';
import { CatalogAuthority } from './catalog';
import { LearnerAuthority } from './progress';
import { ObjectStorage } from './media';
import { reviewedGate } from './runtime-boundary';

// Existing internal ports, not new wire grants. No accepting Auth/owner adapter
// exists yet. The host must independently review/provide each of these boundaries.
export interface LearningAttachment {
  http: HttpAuthority;
  catalog: CatalogAuthority;
  learner: LearnerAuthority;
  storage: ObjectStorage;
  assertCurrent(): void;
}
export function createReviewedLearningComposition(env: NodeJS.ProcessEnv, ports: LearningAttachment) {
  const current = reviewedGate(env, ports?.assertCurrent?.bind(ports));
  for (const method of [ports?.http?.authenticate, ports?.catalog?.callerScope,
    ports?.catalog?.require, ports?.learner?.resolve, ports?.learner?.require,
    ports?.storage?.put, ports?.storage?.get])
    if (typeof method !== 'function') throw new Error('Complete Learning attachment required');
  const authenticate = ports.http.authenticate.bind(ports.http);
  const scope = ports.catalog.callerScope.bind(ports.catalog);
  const resolve = ports.learner.resolve.bind(ports.learner);
  const catalogRequire = ports.catalog.require.bind(ports.catalog);
  const learnerRequire = ports.learner.require.bind(ports.learner);
  const put = ports.storage.put.bind(ports.storage), get = ports.storage.get.bind(ports.storage);
  const proofs = new WeakMap<object, unknown>();
  const learners = new WeakMap<object, Readonly<{ callerScope: string; learnerId: string }>>();
  const callers = new WeakMap<object, string>();
  const original = (proof: unknown) => {
    current();
    if (!proof || typeof proof !== 'object' || !proofs.has(proof))
      throw new ServiceUnavailableException('Invocation authority unavailable');
    return proofs.get(proof);
  };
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
    catalog: Object.freeze({
      async callerScope(proof: unknown) {
        const result = await scope(original(proof)); current();
        const key = proof as object, previous = callers.get(key);
        if (typeof result !== 'string' || !result || (previous !== undefined && previous !== result))
          throw new ServiceUnavailableException('Caller identity changed');
        callers.set(key, result); return result;
      },
      async require(proof: unknown, action: string, course: string, tx: PoolClient) {
        const result: unknown = catalogRequire(original(proof), action, course, tx);
        // Existing ports return Promise<void>. Host checks under locks must still be
        // bounded/local; this bridge cannot establish external commit-time fencing.
        if (await result !== undefined) throw new ServiceUnavailableException('Authority result invalid');
        current();
      },
    }),
    learner: Object.freeze({
      async resolve(proof: unknown) {
        const result = Object.freeze({ ...await resolve(original(proof)) }); current();
        const key = proof as object, previous = learners.get(key);
        if (!result.callerScope || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(result.learnerId) ||
            (previous && (previous.callerScope !== result.callerScope || previous.learnerId !== result.learnerId)))
          throw new ServiceUnavailableException('Learner identity changed');
        learners.set(key, result); return result;
      },
      async require(proof: unknown, action: string, course: string, learner: string, tx: PoolClient) {
        const source = original(proof), identity = learners.get(proof as object);
        if (!identity || identity.learnerId !== learner) throw new ServiceUnavailableException('Learner binding unavailable');
        const result: unknown = await learnerRequire(source, action, course, learner, tx);
        if (result !== undefined) throw new ServiceUnavailableException('Authority result invalid');
        current();
      },
    }),
    storage: Object.freeze({
      async put(...args: Parameters<ObjectStorage['put']>) { current(); const result = await put(...args); current(); return result; },
      async get(...args: Parameters<ObjectStorage['get']>) { current(); const result = await get(...args); current(); return result; },
    }),
  });
}
export type ReviewedLearningComposition = ReturnType<typeof createReviewedLearningComposition>;
