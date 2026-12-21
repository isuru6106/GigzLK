import {
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { AssertionAdmissionService } from './assertion-admission.service';
import { InternalAuthHttpService } from './internal-auth-http.service';

describe('InternalAuthHttpService', () => {
  const marketplaceIssuer = 'urn:gigzlk:local:bff:marketplace';
  const adminIssuer = 'urn:gigzlk:local:bff:admin';

  const execute = jest.fn<
    Promise<string>,
    [string, (issuer: string) => boolean, (issuer: string) => unknown]
  >();

  const admission = { execute } as unknown as AssertionAdmissionService;
  const operation = () => 'completed';

  const request = {
    method: 'POST',
    originalUrl: '/internal/v1/auth/login',
    rawHeaders: ['Authorization', 'Bearer AQ.AQ.AQ'],
  };

  let previousMarketplace: string | undefined;
  let previousAdmin: string | undefined;
  let previousOperations: string | undefined;
  let previousLearning: string | undefined;
  let previousService: string | undefined;

  beforeEach(() => {
    previousLearning = process.env.AUTH_LEARNING_SERVICE_ISSUER;
    delete process.env.AUTH_LEARNING_SERVICE_ISSUER;
    previousOperations = process.env.AUTH_OPERATIONS_SERVICE_ISSUER;
    previousService = process.env.AUTH_MARKETPLACE_SERVICE_ISSUER;
    delete process.env.AUTH_OPERATIONS_SERVICE_ISSUER;
    delete process.env.AUTH_MARKETPLACE_SERVICE_ISSUER;
    previousMarketplace = process.env.AUTH_MARKETPLACE_BFF_ISSUER;
    previousAdmin = process.env.AUTH_ADMIN_BFF_ISSUER;

    process.env.AUTH_MARKETPLACE_BFF_ISSUER = marketplaceIssuer;
    process.env.AUTH_ADMIN_BFF_ISSUER = adminIssuer;
    execute.mockReset().mockResolvedValue('completed');
  });

  afterEach(() => {
    if (previousLearning === undefined)
      delete process.env.AUTH_LEARNING_SERVICE_ISSUER;
    else process.env.AUTH_LEARNING_SERVICE_ISSUER = previousLearning;
    if (previousOperations === undefined)
      delete process.env.AUTH_OPERATIONS_SERVICE_ISSUER;
    else process.env.AUTH_OPERATIONS_SERVICE_ISSUER = previousOperations;
    if (previousService === undefined)
      delete process.env.AUTH_MARKETPLACE_SERVICE_ISSUER;
    else process.env.AUTH_MARKETPLACE_SERVICE_ISSUER = previousService;
    if (previousMarketplace === undefined) {
      delete process.env.AUTH_MARKETPLACE_BFF_ISSUER;
    } else {
      process.env.AUTH_MARKETPLACE_BFF_ISSUER = previousMarketplace;
    }

    if (previousAdmin === undefined) {
      delete process.env.AUTH_ADMIN_BFF_ISSUER;
    } else {
      process.env.AUTH_ADMIN_BFF_ISSUER = previousAdmin;
    }
  });

  it('passes the token, permission check and operation to admission', async () => {
    const service = new InternalAuthHttpService(admission);

    await expect(service.execute(request, operation)).resolves.toBe(
      'completed',
    );

    const [token, isAllowed, callback] = execute.mock.calls[0];

    expect(token).toBe('AQ.AQ.AQ');
    expect(callback).toBe(operation);
    expect(isAllowed(marketplaceIssuer)).toBe(true);
    expect(isAllowed(adminIssuer)).toBe(true);
    expect(isAllowed('unknown')).toBe(false);
  });

  it('restricts the MFA operation to the admin issuer', async () => {
    const service = new InternalAuthHttpService(admission);

    await service.execute(
      { ...request, originalUrl: '/internal/v1/auth/mfa/challenge' },
      operation,
    );

    const isAllowed = execute.mock.calls[0][1];

    expect(isAllowed(marketplaceIssuer)).toBe(false);
    expect(isAllowed(adminIssuer)).toBe(true);
  });

  it('rejects a path alias before calling admission', () => {
    const service = new InternalAuthHttpService(admission);

    expect(() =>
      service.execute(
        { ...request, originalUrl: '/internal/v1/auth/login?' },
        operation,
      ),
    ).toThrow(NotFoundException);
    expect(execute).not.toHaveBeenCalled();
  });

  it('rejects a missing Bearer header before calling admission', () => {
    const service = new InternalAuthHttpService(admission);

    expect(() =>
      service.execute({ ...request, rawHeaders: [] }, operation),
    ).toThrow(UnauthorizedException);
    expect(execute).not.toHaveBeenCalled();
  });

  it('returns unavailable when both issuer settings are absent', () => {
    delete process.env.AUTH_MARKETPLACE_BFF_ISSUER;
    delete process.env.AUTH_ADMIN_BFF_ISSUER;
    const service = new InternalAuthHttpService(admission);

    expect(() => service.execute(request, operation)).toThrow(
      ServiceUnavailableException,
    );
    expect(execute).not.toHaveBeenCalled();
  });

  it('rejects partial issuer configuration at construction', () => {
    delete process.env.AUTH_ADMIN_BFF_ISSUER;

    expect(() => new InternalAuthHttpService(admission)).toThrow(
      'Invalid BFF permission configuration.',
    );
  });

  it.each([
    '/internal/v1/auth/session/check',
    '/internal/v1/auth/login',
    '/internal/v1/auth/refresh',
    '/internal/v1/auth/logout',
    '/internal/v1/auth/logout-all',
    '/internal/v1/auth/mfa/challenge',
  ])('limits Operations permission on %s', async (path) => {
    const operationsIssuer = 'urn:gigzlk:local:service:operations';
    process.env.AUTH_OPERATIONS_SERVICE_ISSUER = operationsIssuer;
    const service = new InternalAuthHttpService(admission);
    await service.execute(
      { ...request, originalUrl: path },
      operation,
      'marketplace',
    );
    const allowed = execute.mock.calls[0][1];
    expect(allowed(operationsIssuer)).toBe(
      path === '/internal/v1/auth/session/check',
    );
    expect(allowed('unregistered-service')).toBe(false);
    expect(allowed(adminIssuer)).toBe(false);
  });

  it('supports Operations registration without enabling BFF operations', async () => {
    delete process.env.AUTH_MARKETPLACE_BFF_ISSUER;
    delete process.env.AUTH_ADMIN_BFF_ISSUER;
    process.env.AUTH_OPERATIONS_SERVICE_ISSUER =
      'urn:gigzlk:local:service:operations';
    const service = new InternalAuthHttpService(admission);
    await service.execute(
      { ...request, originalUrl: '/internal/v1/auth/session/check' },
      operation,
      'marketplace',
    );
    const allowed = execute.mock.calls[0][1];
    expect(allowed('urn:gigzlk:local:service:operations')).toBe(true);
    expect(allowed(marketplaceIssuer)).toBe(false);
  });

  it.each([
    '',
    ' operations ',
    'a'.repeat(256),
    marketplaceIssuer,
    adminIssuer,
    'urn:gigzlk:local:service:marketplace',
  ])('rejects invalid or overlapping Operations registration %s', (issuer) => {
    process.env.AUTH_MARKETPLACE_SERVICE_ISSUER =
      'urn:gigzlk:local:service:marketplace';
    process.env.AUTH_OPERATIONS_SERVICE_ISSUER = issuer;
    expect(() => new InternalAuthHttpService(admission)).toThrow(
      'Invalid domain service issuer configuration',
    );
  });

  it.each([
    '/internal/v1/auth/session/check',
    '/internal/v1/auth/login',
    '/internal/v1/auth/refresh',
    '/internal/v1/auth/logout',
    '/internal/v1/auth/logout-all',
    '/internal/v1/auth/mfa/challenge',
  ])('grants Learning only the exact session check on %s', async (path) => {
    process.env.AUTH_LEARNING_SERVICE_ISSUER =
      'urn:gigzlk:local:service:learning';
    const service = new InternalAuthHttpService(admission);
    await service.execute(
      { ...request, originalUrl: path },
      operation,
      'marketplace',
    );
    const allowed = execute.mock.calls[0][1];
    expect(allowed('urn:gigzlk:local:service:learning')).toBe(
      path === '/internal/v1/auth/session/check',
    );
    expect(allowed(adminIssuer)).toBe(false);
  });

  it('supports an isolated Learning registration without enabling BFF operations', async () => {
    delete process.env.AUTH_MARKETPLACE_BFF_ISSUER;
    delete process.env.AUTH_ADMIN_BFF_ISSUER;
    process.env.AUTH_LEARNING_SERVICE_ISSUER =
      'urn:gigzlk:local:service:learning';
    const service = new InternalAuthHttpService(admission);
    await service.execute(
      { ...request, originalUrl: '/internal/v1/auth/session/check' },
      operation,
      'marketplace',
    );
    expect(execute.mock.calls[0][1]('urn:gigzlk:local:service:learning')).toBe(
      true,
    );
    expect(execute.mock.calls[0][1](marketplaceIssuer)).toBe(false);
  });

  it.each([
    '',
    ' learning ',
    'x'.repeat(256),
    marketplaceIssuer,
    adminIssuer,
    'urn:gigzlk:local:service:marketplace',
    'urn:gigzlk:local:service:operations',
  ])('rejects invalid/overlapping Learning issuer %s', (issuer) => {
    process.env.AUTH_MARKETPLACE_SERVICE_ISSUER =
      'urn:gigzlk:local:service:marketplace';
    process.env.AUTH_OPERATIONS_SERVICE_ISSUER =
      'urn:gigzlk:local:service:operations';
    process.env.AUTH_LEARNING_SERVICE_ISSUER = issuer;
    expect(() => new InternalAuthHttpService(admission)).toThrow(
      'Invalid domain service issuer configuration',
    );
  });

  it('preserves admission failures', async () => {
    const failure = new ServiceUnavailableException();
    execute.mockRejectedValueOnce(failure);
    const service = new InternalAuthHttpService(admission);

    await expect(service.execute(request, operation)).rejects.toBe(failure);
  });
});
