import {
  ConflictException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { AccessSigningKeyService } from '../access-tokens/access-signing-key.service';
import { CredentialsService } from '../credentials/credentials.service';
import { AuthAdmissionSessionService } from './auth-admission-session.service';
import { AuthAdmissionVerificationService } from './auth-admission-verification.service';
import {
  MarketplaceLoginWorkflowAuthority,
  MarketplaceLoginWorkflowService,
} from './marketplace-login-workflow.service';

describe('isolated one-time login workflow', () => {
  const oldIssuer = process.env.AUTH_ACCESS_TOKEN_ISSUER;
  const payload = {
    email: ' user@example.test ',
    password: 'synthetic password',
  };
  const binding = {
    callerIssuer: 'urn:test:bff',
    audience: 'MARKETPLACE' as const,
    contextBinding: 'synthetic',
    namespaceId: 'test',
    attemptComponent: 'test',
    attemptId: 'test',
    verificationClaim: 'test',
  };
  const verified = {
    accountId: 'synthetic',
    authenticatedAt: new Date(),
    credentialVersion: 1,
    marketplaceAuthGeneration: 1,
  };
  const result = {
    accessToken: 'synthetic',
    accessExpiresAt: new Date(),
    sessionId: 'test',
    audience: 'marketplace',
    sessionExpiresAt: new Date(),
  };
  const start = jest.fn(),
    validate = jest.fn(),
    issueAccess = jest.fn(),
    resolve = jest.fn(),
    verificationPermission = jest.fn(),
    issuancePermission = jest.fn();
  const tx = {};
  const verification = { start } as unknown as AuthAdmissionVerificationService;
  const credentials = { validate } as unknown as CredentialsService;
  const sessions = { issueAccess } as unknown as AuthAdmissionSessionService;
  const keys = {} as AccessSigningKeyService;
  const authority = {
    resolve,
    requireVerificationPermission: verificationPermission,
    requireCurrentPermission: issuancePermission,
  };
  const service = () =>
    new MarketplaceLoginWorkflowService(
      verification,
      credentials,
      sessions,
      keys,
      authority,
    );
  beforeEach(() => {
    jest.resetAllMocks();
    process.env.AUTH_ACCESS_TOKEN_ISSUER = 'urn:test:auth';
    resolve.mockResolvedValue({ ...binding });
    validate.mockResolvedValue(verified);
    start.mockImplementation(
      async (_binding: unknown, check: (value: unknown) => Promise<void>) => {
        await check(tx);
      },
    );
    issueAccess.mockImplementation(
      async (
        _binding: unknown,
        _credentials: unknown,
        _issuer: unknown,
        _sign: unknown,
        check: (value: unknown) => Promise<void>,
      ) => {
        await check(tx);
        return result;
      },
    );
  });
  afterAll(() => {
    if (oldIssuer === undefined) delete process.env.AUTH_ACCESS_TOKEN_ISSUER;
    else process.env.AUTH_ACCESS_TOKEN_ISSUER = oldIssuer;
  });
  it('resolves once, claims once, verifies once, then issues with the same binding', async () => {
    await expect(service().login({}, payload)).resolves.toEqual(result);
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenCalledTimes(1);
    expect(validate).toHaveBeenCalledTimes(1);
    expect(validate).toHaveBeenCalledWith({
      email: 'user@example.test',
      password: payload.password,
    });
    expect(start.mock.invocationCallOrder[0]).toBeLessThan(
      validate.mock.invocationCallOrder[0],
    );
    expect(validate.mock.invocationCallOrder[0]).toBeLessThan(
      issueAccess.mock.invocationCallOrder[0],
    );
    expect(verificationPermission).toHaveBeenCalledWith(binding, tx);
    expect(issuancePermission).toHaveBeenCalledWith(binding, verified, tx);
  });
  it('default authority denies without starting verification', async () => {
    await expect(
      new MarketplaceLoginWorkflowService(
        verification,
        credentials,
        sessions,
        keys,
        new MarketplaceLoginWorkflowAuthority(),
      ).login({}, payload),
    ).rejects.toMatchObject({ response: { code: 'AUTH_UNAVAILABLE' } });
    expect(start).not.toHaveBeenCalled();
    expect(validate).not.toHaveBeenCalled();
  });
  it.each([
    null,
    [],
    { email: 'bad', password: 'x' },
    { email: 'user@example.test', password: 'x', accountId: 'untrusted' },
    { email: 'user@example.test', password: '' },
  ])('rejects invalid input before admission %p', async (value) => {
    await expect(service().login({}, value)).rejects.toMatchObject({
      response: { code: 'INVALID_LOGIN_INPUT' },
    });
    expect(resolve).not.toHaveBeenCalled();
  });
  it('uncertain verification-start outcome does not execute the password check', async () => {
    start.mockRejectedValue(new Error('synthetic lost acknowledgement'));
    await expect(service().login({}, payload)).rejects.toMatchObject({
      response: { code: 'AUTH_UNAVAILABLE' },
    });
    expect(start).toHaveBeenCalledTimes(1);
    expect(validate).not.toHaveBeenCalled();
    expect(issueAccess).not.toHaveBeenCalled();
  });
  it('spent verification claim never triggers fallback verification', async () => {
    start.mockRejectedValue(new ConflictException());
    await expect(service().login({}, payload)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(validate).not.toHaveBeenCalled();
  });
  it('denied verification grant prevents password work', async () => {
    verificationPermission.mockRejectedValue(new ForbiddenException());
    await expect(service().login({}, payload)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(validate).not.toHaveBeenCalled();
  });
  it('invalid credentials never issue or repeat verification', async () => {
    validate.mockRejectedValue(new UnauthorizedException());
    await expect(service().login({}, payload)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(validate).toHaveBeenCalledTimes(1);
    expect(issueAccess).not.toHaveBeenCalled();
  });
  it('uncertain issuance does not repeat password verification or change attempt', async () => {
    issueAccess.mockRejectedValue(new Error('synthetic lost acknowledgement'));
    await expect(service().login({}, payload)).rejects.toMatchObject({
      response: { code: 'AUTH_UNAVAILABLE' },
    });
    expect(validate).toHaveBeenCalledTimes(1);
    expect(issueAccess).toHaveBeenCalledTimes(1);
    expect(resolve).toHaveBeenCalledTimes(1);
  });
});
