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
} from './auth-admission-cancellation.service';

export type AdmissionFenceBinding = Readonly<
  CancellationInput & { epoch: string }
>;
export class AuthAdmissionFenceAuthority {
  resolve(proof: unknown): Promise<AdmissionFenceBinding> {
    void proof;
    return Promise.reject(admissionUnavailable());
  }
  // Must verify independently revocable worker scope after lock waits, without
  // network calls or reliance on deleted user access/refresh credentials.
  requireCancellation(
    binding: AdmissionFenceBinding,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    void binding;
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
  ): Promise<AdmissionFenceBinding & { status: 'AUTH_ADMISSION_CANCELLED' }> {
    try {
      const resolved = await this.authority.resolve(proof);
      const binding = Object.freeze({
        callerIssuer: resolved.callerIssuer,
        audience: resolved.audience,
        contextBinding: resolved.contextBinding,
        namespaceId: resolved.namespaceId.toLowerCase(),
        attemptComponent: resolved.attemptComponent.toLowerCase(),
        epoch: resolved.epoch.toLowerCase(),
      });
      await this.cancellations.cancelForRecovery(
        binding,
        (tx) => this.authority.requireCancellation(binding, tx),
        this.limits,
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
