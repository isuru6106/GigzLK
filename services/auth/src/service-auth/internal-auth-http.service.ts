import {
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Request } from 'express';
import { AssertionAdmissionService } from './assertion-admission.service';
import { extractServiceAssertion } from './assertion-bearer';
import { resolveInternalAuthOperation } from './assertion-operation';
import { buildBffPermissions } from './assertion-permissions';

type InternalAuthRequest = Pick<
  Request,
  'method' | 'originalUrl' | 'rawHeaders'
>;

@Injectable()
export class InternalAuthHttpService {
  private readonly isAllowed:
    ReturnType<typeof buildBffPermissions> | undefined;

  private readonly marketplaceIssuer = process.env.AUTH_MARKETPLACE_BFF_ISSUER;

  private readonly marketplaceServiceIssuer =
    process.env.AUTH_MARKETPLACE_SERVICE_ISSUER;

  private readonly operationsServiceIssuer =
    process.env.AUTH_OPERATIONS_SERVICE_ISSUER;

  private readonly learningServiceIssuer =
    process.env.AUTH_LEARNING_SERVICE_ISSUER;

  constructor(private readonly admission: AssertionAdmissionService) {
    const serviceIssuers = [
      this.marketplaceServiceIssuer,
      this.operationsServiceIssuer,
      this.learningServiceIssuer,
    ].filter((issuer): issuer is string => issuer !== undefined);
    const bffIssuers = [
      this.marketplaceIssuer,
      process.env.AUTH_ADMIN_BFF_ISSUER,
    ];
    if (
      new Set(serviceIssuers).size !== serviceIssuers.length ||
      serviceIssuers.some(
        (issuer) =>
          !issuer ||
          issuer.trim() !== issuer ||
          issuer.length > 255 ||
          bffIssuers.includes(issuer),
      )
    ) {
      throw new Error('Invalid domain service issuer configuration');
    }
    const marketplaceIssuer = this.marketplaceIssuer;
    const adminIssuer = process.env.AUTH_ADMIN_BFF_ISSUER;

    if (marketplaceIssuer === undefined && adminIssuer === undefined) {
      this.isAllowed = undefined;
      return;
    }

    this.isAllowed = buildBffPermissions({
      marketplaceIssuer: marketplaceIssuer ?? '',
      adminIssuer: adminIssuer ?? '',
    });
  }

  execute<T>(
    request: InternalAuthRequest,
    operation: (issuer: string) => T | Promise<T>,
    requiredAudience?: 'marketplace',
  ): Promise<T> {
    const target = resolveInternalAuthOperation(
      request.method,
      request.originalUrl,
    );

    if (target === undefined) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'The requested resource was not found.',
      });
    }

    const token = extractServiceAssertion(request.rawHeaders);
    const isAllowed = this.isAllowed;

    if (
      isAllowed === undefined &&
      this.marketplaceServiceIssuer === undefined &&
      this.operationsServiceIssuer === undefined &&
      this.learningServiceIssuer === undefined
    ) {
      throw new ServiceUnavailableException({
        code: 'AUTH_UNAVAILABLE',
        message: 'Authentication is temporarily unavailable.',
      });
    }

    return this.admission.execute(
      token,
      (issuer) =>
        (issuer === this.marketplaceServiceIssuer ||
        issuer === this.operationsServiceIssuer ||
        issuer === this.learningServiceIssuer
          ? target === '/internal/v1/auth/session/check'
          : (isAllowed?.(issuer, target) ?? false)) &&
        (requiredAudience !== 'marketplace' ||
          issuer === this.marketplaceIssuer ||
          issuer === this.marketplaceServiceIssuer ||
          issuer === this.operationsServiceIssuer ||
          issuer === this.learningServiceIssuer),
      operation,
    );
  }
}
