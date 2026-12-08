import {
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client';
import { admissionUnavailable } from './auth-admission-lock';
import {
  AuthAdmissionCancellationService,
  type CancellationInput,
  type AdmissionCancellationHooks,
} from './auth-admission-cancellation.service';

export type AdmissionFenceBinding = Readonly<
  CancellationInput & { epoch: string }
>;
// Evidence of independent service admission/grant resolution, never user tokens.
// Issuers, registration, freshness limits and accepting proof format remain open.
export type AdmissionFenceGrantEvidence = Readonly<{
  workerIssuer: string;
  workerSubject: string;
  serviceAudience: string;
  grantIssuer: string;
  grantId: string;
  grantVersion: number;
  action: 'CANCEL_LOGIN';
  issuedAtMs: number;
  expiresAtMs: number;
}>;
export type AdmissionFenceAuthorization = Readonly<{
  binding: AdmissionFenceBinding;
  grant: AdmissionFenceGrantEvidence;
}>;
export class AuthAdmissionFenceAuthority {
  resolve(proof: unknown): Promise<AdmissionFenceAuthorization> {
    void proof;
    return Promise.reject(admissionUnavailable());
  }
  // Must verify independently revocable worker scope after lock waits, without
  // network calls or reliance on deleted user access/refresh credentials.
  // Recheck this exact grant ID/version, issuer/worker/audience/action/resource,
  // current validity interval and local revocation state. No shared request state.
  requireCancellation(
    binding: AdmissionFenceBinding,
    grant: AdmissionFenceGrantEvidence,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    void binding;
    void grant;
    void tx;
    return Promise.reject(admissionUnavailable());
  }
}

@Injectable()
export class AuthAdmissionFenceService {
  private readonly limits: Readonly<{ global: number; perCaller: number }>;
  constructor(
    private readonly cancellations: AuthAdmissionCancellationService,
    private readonly authority: AuthAdmissionFenceAuthority,
    limits: Readonly<{ global: number; perCaller: number }>,
  ) {
    this.limits = Object.freeze({ ...limits });
  }

  async cancel(
    proof: unknown,
    hooks?: AdmissionCancellationHooks,
  ): Promise<AdmissionFenceBinding & { status: 'AUTH_ADMISSION_CANCELLED' }> {
    try {
      const resolved = await this.authority.resolve(proof);
      const target = resolved.binding;
      const binding = Object.freeze({
        callerIssuer: target.callerIssuer,
        audience: target.audience,
        contextBinding: target.contextBinding,
        namespaceId: target.namespaceId.toLowerCase(),
        attemptComponent: target.attemptComponent.toLowerCase(),
        epoch: target.epoch.toLowerCase(),
      });
      const source = resolved.grant;
      const grant = Object.freeze({
        workerIssuer: source.workerIssuer,
        workerSubject: source.workerSubject,
        serviceAudience: source.serviceAudience,
        grantIssuer: source.grantIssuer,
        grantId: source.grantId,
        grantVersion: source.grantVersion,
        action: source.action,
        issuedAtMs: source.issuedAtMs,
        expiresAtMs: source.expiresAtMs,
      });
      if (
        [
          grant.workerIssuer,
          grant.workerSubject,
          grant.serviceAudience,
          grant.grantIssuer,
          grant.grantId,
        ].some(
          (value) =>
            typeof value !== 'string' ||
            !value ||
            value.length > 255 ||
            value.trim() !== value,
        ) ||
        ['MARKETPLACE', 'marketplace', 'ADMIN', 'admin'].includes(
          grant.serviceAudience,
        ) ||
        grant.action !== 'CANCEL_LOGIN' ||
        !Number.isSafeInteger(grant.grantVersion) ||
        grant.grantVersion < 1 ||
        !Number.isSafeInteger(grant.issuedAtMs) ||
        grant.issuedAtMs < 0 ||
        !Number.isSafeInteger(grant.expiresAtMs) ||
        grant.expiresAtMs <= grant.issuedAtMs
      )
        throw admissionUnavailable();
      await this.cancellations.cancelForRecovery(
        binding,
        (tx) => this.authority.requireCancellation(binding, grant, tx),
        this.limits,
        hooks,
      );
      return { ...binding, status: 'AUTH_ADMISSION_CANCELLED' };
    } catch (error) {
      if (
        error instanceof ConflictException ||
        error instanceof ForbiddenException
      )
        throw error;
      throw admissionUnavailable();
    }
  }
}
