import { AccessSigningKeyService } from '../access-tokens/access-signing-key.service';
import { AuthAdmissionSessionService } from './auth-admission-session.service';
import {
  MarketplaceLoginIssuanceAuthority,
  MarketplaceLoginIssuanceService,
} from './marketplace-login-issuance.service';

describe('isolated access-only login issuance authority', () => {
  const previousIssuer = process.env.AUTH_ACCESS_TOKEN_ISSUER;
  const resolve = jest.fn(),
    permission = jest.fn(),
    issueAccess = jest.fn(),
    sign = jest.fn();
  const credentials = {
    accountId: '11111111-1111-4111-8111-111111111111',
    authenticatedAt: new Date(),
    credentialVersion: 1,
    marketplaceAuthGeneration: 1,
  };
  const binding = {
    callerIssuer: 'urn:test:bff',
    audience: 'MARKETPLACE' as const,
    contextBinding: 'synthetic',
    namespaceId: credentials.accountId,
    attemptComponent: credentials.accountId,
    attemptId: credentials.accountId,
    verificationClaim: 'synthetic',
  };
  const sessions = { issueAccess } as unknown as AuthAdmissionSessionService;
  const keys = { sign } as unknown as AccessSigningKeyService;
  beforeEach(() => {
    jest.resetAllMocks();
    process.env.AUTH_ACCESS_TOKEN_ISSUER = 'urn:test:auth';
    resolve.mockResolvedValue({ ...binding });
  });
  afterAll(() => {
    if (previousIssuer === undefined)
      delete process.env.AUTH_ACCESS_TOKEN_ISSUER;
    else process.env.AUTH_ACCESS_TOKEN_ISSUER = previousIssuer;
  });
  it('default authority denies before issuance', async () => {
    await expect(
      new MarketplaceLoginIssuanceService(
        sessions,
        keys,
        new MarketplaceLoginIssuanceAuthority(),
      ).issue({}, credentials),
    ).rejects.toMatchObject({ response: { code: 'AUTH_UNAVAILABLE' } });
    expect(issueAccess).not.toHaveBeenCalled();
  });
  it('requires server-configured issuer', async () => {
    delete process.env.AUTH_ACCESS_TOKEN_ISSUER;
    await expect(
      new MarketplaceLoginIssuanceService(sessions, keys, {
        resolve,
        requireCurrentPermission: permission,
      }).issue({}, credentials),
    ).rejects.toMatchObject({ response: { code: 'AUTH_UNAVAILABLE' } });
    expect(resolve).not.toHaveBeenCalled();
  });
  it('snapshots verification evidence before asynchronous authority resolution', async () => {
    const mutable = {
      ...credentials,
      authenticatedAt: new Date(credentials.authenticatedAt),
    };
    resolve.mockImplementation(() => {
      mutable.credentialVersion = 9;
      mutable.authenticatedAt.setTime(0);
      return { ...binding };
    });
    issueAccess.mockResolvedValue({ status: 'synthetic' });
    await new MarketplaceLoginIssuanceService(sessions, keys, {
      resolve,
      requireCurrentPermission: permission,
    }).issue({}, mutable);
    const calls = issueAccess.mock.calls as unknown[][];
    expect(calls[0][1]).toEqual(credentials);
    expect(Object.isFrozen(calls[0][0])).toBe(true);
  });
});
