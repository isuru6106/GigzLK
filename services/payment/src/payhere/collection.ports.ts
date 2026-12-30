import { Injectable } from '@nestjs/common';
import type { PayHereAttempt, Payment } from '../generated/prisma/client';
import { CollectionUnavailable, type CheckoutBuyer } from './payhere.provider';
export type CollectionPrincipal = Readonly<{ scope: string }>;
export type CollectionStage =
  'operation-lock' | 'payment-lock' | 'record' | 'disclosure';
export function validId(value: string): string {
  if (
    typeof value !== 'string' ||
    !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(value)
  )
    throw new CollectionUnavailable();
  return value;
}
@Injectable()
export class PayHereCollectionAuthority {
  admit(
    _action: 'checkout' | 'lookup' | 'reconcile',
    _resource: string,
  ): Promise<CollectionPrincipal> {
    void _action;
    void _resource;
    return Promise.reject(new CollectionUnavailable());
  }
  check(
    _p: CollectionPrincipal,
    _stage: CollectionStage,
    _resource: Payment | PayHereAttempt,
  ): Promise<void> {
    void _p;
    void _stage;
    void _resource;
    return Promise.reject(new CollectionUnavailable());
  }
  customer(_p: CollectionPrincipal, _payment: Payment): Promise<CheckoutBuyer> {
    void _p;
    void _payment;
    return Promise.reject(new CollectionUnavailable());
  }
  // Callback trust is independent of browser sessions and financial action grants.
  // Implementations must check the captured merchant/environment registration locally.
  callback(_attempt: PayHereAttempt): void {
    void _attempt;
    throw new CollectionUnavailable();
  }
}

// Trusted host attachment only; no registrations or grants are supplied by flags.
@Injectable()
export class PayHereSandboxHostBindings {
  forRequest(_request: unknown): PayHereCollectionAuthority {
    void _request;
    throw new CollectionUnavailable();
  }
}

export function assertSandboxAuthorityProfile(env: NodeJS.ProcessEnv): void {
  if (
    env.PAYHERE_SANDBOX_TEST_AUTHORITY_ENABLED !== 'true' ||
    env.PAYHERE_SANDBOX !== 'true' ||
    !['test', 'development'].includes(env.NODE_ENV ?? '') ||
    env.PAYMENT_RUNTIME_PROFILE !== 'REVIEWED_NON_PRODUCTION' ||
    env.CORE_SPINE_RUNTIME_PROFILE !== 'REVIEWED_NON_PRODUCTION'
  )
    throw new CollectionUnavailable();
}

/** Restrictive wrapper; the independently reviewed host still owns current grants. */
export function sandboxCollectionAuthority(
  env: NodeJS.ProcessEnv,
  provider: import('./payhere.provider').PayHereCheckout,
  host: PayHereSandboxHostBindings | undefined,
  request: unknown,
): PayHereCollectionAuthority {
  if (env.PAYHERE_SANDBOX_TEST_AUTHORITY_ENABLED !== 'true')
    return new PayHereCollectionAuthority();
  assertSandboxAuthorityProfile(env);
  if (!host) throw new CollectionUnavailable();
  const authority = host.forRequest(request);
  const names = [
    'PAYHERE_SANDBOX_TEST_AUTHORITY_ENABLED',
    'PAYHERE_SANDBOX',
    'NODE_ENV',
    'PAYMENT_RUNTIME_PROFILE',
    'CORE_SPINE_RUNTIME_PROFILE',
  ];
  const pinned = Object.freeze(
    Object.fromEntries(names.map((name) => [name, env[name]])),
  );
  const current = () => {
    assertSandboxAuthorityProfile(env);
    if (names.some((name) => env[name] !== pinned[name]))
      throw new CollectionUnavailable();
    provider.current();
  };
  const admissions = new Map<
    string,
    {
      principal: CollectionPrincipal;
      action: 'checkout' | 'lookup';
      resource: string;
    }
  >();
  const bound = (
    p: CollectionPrincipal,
    resource: Payment | PayHereAttempt,
  ) => {
    current();
    const admission = admissions.get(p.scope);
    if (
      !admission ||
      ('ownerScope' in resource && resource.ownerScope !== p.scope) ||
      (admission.action === 'checkout' &&
        ('paymentId' in resource ? resource.paymentId : resource.id) !==
          admission.resource) ||
      (admission.action === 'lookup' &&
        (!('operationId' in resource) ||
          resource.operationId !== admission.resource))
    )
      throw new CollectionUnavailable();
    return admission.principal;
  };
  return {
    async admit(action, resource) {
      current();
      if (action === 'reconcile') throw new CollectionUnavailable();
      validId(resource);
      const admitted = await authority.admit(action, resource);
      current();
      if (
        typeof admitted?.scope !== 'string' ||
        !/^[\x21-\x7e]{1,200}$/.test(admitted.scope)
      )
        throw new CollectionUnavailable();
      const p = Object.freeze({ scope: admitted.scope });
      if (admissions.has(p.scope)) throw new CollectionUnavailable();
      admissions.set(p.scope, {
        principal: Object.freeze(admitted),
        action,
        resource,
      });
      return p;
    },
    async check(p, stage, resource) {
      const original = bound(p, resource);
      const result: unknown = await authority.check(original, stage, resource);
      if (result !== undefined) throw new CollectionUnavailable();
      bound(p, resource);
    },
    async customer(p, payment) {
      const original = bound(p, payment);
      const result = await authority.customer(original, payment);
      bound(p, payment);
      return result;
    },
    callback(attempt) {
      current();
      if (
        attempt.provider !== 'PAYHERE' ||
        attempt.environment !== 'SANDBOX' ||
        attempt.merchantId !== provider.configuration.merchantId
      )
        throw new CollectionUnavailable();
      // Must be a current local synchronous registration assertion, not network I/O.
      const result: unknown = authority.callback(attempt);
      if (result !== undefined) {
        // Observe an invalid asynchronous implementation without accepting it.
        void Promise.resolve(result).catch(() => undefined);
        throw new CollectionUnavailable();
      }
      current();
    },
  };
}
