import type { JobCatalogueContract } from './job-catalogue-validation';
import { ServiceUnavailableException } from '@nestjs/common';
import type { KeyObject } from 'node:crypto';
import { AuthJwksResolver } from './auth-jwks-resolver';
import { AuthSessionCurrentAuthority } from './auth-session-write-authority';
import { MarketplaceServiceAssertionSigner } from './marketplace-service-assertion-signer';
import { UserProfileWriteAuthority } from './user-profile-write-authority';
import {
  parseStrictJsonObject,
  type MarketplaceWriteAuthority,
  type VerifiedMarketplaceAccess,
} from './marketplace-access';
import type { OfferAuthorization } from './offer-mutation-authority';
import type { MarketplaceRuntimeComposition } from './runtime';

export type MarketplaceOperation = Parameters<
  MarketplaceWriteAuthority['requireWrite']
>[1];
export interface ReviewedMarketplacePolicy {
  // Local current registration/grant/restore decision, supplied independently of keys/config.
  // Must be synchronous and fail closed; no network work or shared request context.
  assertCurrent(): void;
  assertOffer?(context: OfferAuthorization): void;
  assertPermission(
    principal: VerifiedMarketplaceAccess,
    operation: MarketplaceOperation,
  ): void;
}
export type ReviewedMarketplaceAdapters = Readonly<{
  profile: 'REVIEWED_NON_PRODUCTION';
  jobCatalogue?: JobCatalogueContract;
  accessIssuer: string;
  authJwksUrl: string;
  authSessionCheckUrl: string;
  userEligibilityUrl: string;
  caller: Readonly<{ issuer: string; subject: string; kid: string }>;
  authAudience: string;
  userAudience: string;
  privateKey: KeyObject;
}>;
const operations: readonly MarketplaceOperation[] = Object.freeze([
  'PUBLISH_JOB',
  'READ_OWN_JOBS',
  'SUBMIT_APPLICATION',
  'READ_APPLICATIONS',
  'WITHDRAW_APPLICATION',
  'REVIEW_APPLICATIONS',
]);
function unavailable(): never {
  throw new ServiceUnavailableException({
    code: 'AUTH_UNAVAILABLE',
    message: 'Authentication unavailable',
  });
}
function synchronous(check: () => unknown): void {
  const result = check();
  if (result !== undefined) {
    if (typeof (result as { then?: unknown })?.then === 'function')
      void Promise.resolve(result).catch(() => {});
    unavailable();
  }
}

// Explicit host composition only: ordinary main/import never calls this factory.
// No configuration file, key or session-check grant creates domain/restore authority.
export function createReviewedMarketplaceComposition(
  input: ReviewedMarketplaceAdapters,
  policy: ReviewedMarketplacePolicy,
): MarketplaceRuntimeComposition {
  const options = Object.freeze({
    ...input,
    caller: Object.freeze({ ...input.caller }),
  });
  if (
    options.profile !== 'REVIEWED_NON_PRODUCTION' ||
    process.env.NODE_ENV === 'production' ||
    typeof policy?.assertCurrent !== 'function' ||
    typeof policy?.assertPermission !== 'function' ||
    !options.accessIssuer ||
    options.accessIssuer.trim() !== options.accessIssuer ||
    !options.authAudience ||
    !options.userAudience ||
    options.authAudience === options.userAudience
  ) {
    throw new Error(
      'Reviewed Marketplace configuration and independent authority required',
    );
  }
  // Pin methods, not a mutable per-request object supplied by the host.
  const current = policy.assertCurrent.bind(policy),
    permission = policy.assertPermission.bind(policy),
    offer = policy.assertOffer?.bind(policy);
  const assertCurrent = () => {
    if (process.env.NODE_ENV === 'production') unavailable();
    synchronous(current);
  };
  assertCurrent();
  const jwks = new AuthJwksResolver(options.authJwksUrl);
  if (
    new URL(options.authJwksUrl).origin !==
    new URL(options.authSessionCheckUrl).origin
  ) {
    throw new Error(
      'Auth discovery and session check must use the same reviewed origin',
    );
  }
  const authSigner = new MarketplaceServiceAssertionSigner(
    { ...options.caller, audience: options.authAudience },
    options.privateKey,
  );
  const userSigner = new MarketplaceServiceAssertionSigner(
    { ...options.caller, audience: options.userAudience },
    options.privateKey,
  );
  const session = new AuthSessionCurrentAuthority(
    options.authSessionCheckUrl,
    (signal) => authSigner.issue(signal),
  );
  const eligibility = new UserProfileWriteAuthority(
    options.userEligibilityUrl,
    (signal) => userSigner.issue(signal),
  );
  const requireSession = async (
    principal: VerifiedMarketplaceAccess,
    token: string,
  ) => {
    const pinned = Object.freeze({ ...principal });
    assertCurrent();
    await session.requireCurrent(pinned, token);
    assertCurrent();
  };
  const writeAuthority: MarketplaceWriteAuthority = Object.freeze({
    async requireWrite(
      principal: VerifiedMarketplaceAccess,
      operation: MarketplaceOperation,
      token?: string,
    ) {
      if (!operations.includes(operation) || !token) unavailable();
      const pinned = Object.freeze({ ...principal });
      const authorize = () => {
        assertCurrent();
        if (Date.now() >= pinned.expiresAt * 1000) unavailable();
        synchronous(() => permission(pinned, operation));
      };
      // Domain permission is independent of current Auth identity and profile eligibility.
      authorize();
      await requireSession(pinned, token);
      authorize();
      await eligibility.requireWrite(pinned, operation);
      authorize();
    },
  });
  const health = async (origin: string, service: string) => {
    const signal = AbortSignal.timeout(3000);
    const response = await fetch(new URL('/health/ready', origin), {
      redirect: 'error',
      signal,
      headers: { 'Accept-Encoding': 'identity' },
    });
    const reader = response.body?.getReader();
    if (!reader) unavailable();
    const chunks: Buffer[] = [];
    let bytes = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.length;
        if (bytes > 8192) {
          void reader.cancel().catch(() => {});
          unavailable();
        }
        chunks.push(Buffer.from(value));
      }
    } finally {
      reader.releaseLock();
    }
    const body = parseStrictJsonObject(Buffer.concat(chunks));
    if (
      response.status !== 200 ||
      body.status !== 'UP' ||
      body.service !== service ||
      (service === 'user' && body.businessRoutes !== 'ENABLED')
    )
      unavailable();
    signal.throwIfAborted();
  };
  return Object.freeze({
    assertCurrent,
    async checkDependencies() {
      assertCurrent();
      await Promise.all([
        jwks.checkReadiness(),
        health(new URL(options.authSessionCheckUrl).origin, 'auth'),
        health(new URL(options.userEligibilityUrl).origin, 'user'),
      ]);
      assertCurrent();
    },
    create() {
      assertCurrent();
      return Object.freeze({
        issuer: options.accessIssuer,
        jobCatalogue: options.jobCatalogue,
        keys: jwks,
        requireSession,
        writeAuthority,
        offerAuthority: Object.freeze({ assertCurrent(context: OfferAuthorization) {
          assertCurrent(); if (!offer) unavailable();
          synchronous(() => offer(context));
        } }),
      });
    },
  });
}
