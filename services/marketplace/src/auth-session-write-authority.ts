import { ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { parseStrictJsonObject, type MarketplaceWriteAuthority } from './marketplace-access';

export class AuthSessionCurrentAuthority {
  private readonly endpoint: URL;

  constructor(
    endpoint: string,
    private readonly serviceAssertion: (signal: AbortSignal) => Promise<string>,
  ) {
    const url = new URL(endpoint);
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
        url.pathname !== '/internal/v1/auth/session/check' ||
        url.username || url.password || url.search || url.hash) {
      throw new Error('Invalid Auth session endpoint');
    }
    this.endpoint = url;
  }

  async requireCurrent(
    principal: Parameters<MarketplaceWriteAuthority['requireWrite']>[0],
    accessToken?: string,
  ): Promise<void> {
    const unavailable = () => new ServiceUnavailableException({
      code: 'AUTH_UNAVAILABLE', message: 'Authentication unavailable',
    });
    if (!accessToken) throw unavailable();
    const signal = AbortSignal.timeout(3000);
    try {
      const assertion = await this.serviceAssertion(signal);
      signal.throwIfAborted();
      if (!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(assertion) ||
          assertion.length > 4096) throw unavailable();
      const response = await fetch(this.endpoint, {
        method: 'POST', redirect: 'error', signal,
        headers: { Authorization: 'Bearer ' + assertion,
          'Content-Type': 'application/json', 'Accept-Encoding': 'identity' },
        body: JSON.stringify({ accessToken }),
      });
      const reader = response.body?.getReader();
      if (!reader) throw unavailable();
      const chunks: Buffer[] = [];
      let length = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          length += value.length;
          if (length > 8192) {
            void reader.cancel().catch(() => undefined);
            throw unavailable();
          }
          chunks.push(Buffer.from(value));
        }
      } finally {
        reader.releaseLock();
      }
      const body = parseStrictJsonObject(Buffer.concat(chunks));
      if (response.status === 401 && body.code === 'SESSION_INVALID') {
        throw new UnauthorizedException({ code: 'SESSION_INVALID', message: 'Invalid session' });
      }
      if (response.status !== 200 || body.status !== 'ACTIVE' ||
          body.accountId !== principal.accountId || body.sessionId !== principal.sessionId ||
          body.audience !== 'marketplace' ||
          !Array.isArray(body.authenticationMethods) ||
          body.authenticationMethods.length !== 1 || body.authenticationMethods[0] !== 'PASSWORD' ||
          typeof body.sessionExpiresAt !== 'string' ||
          !Number.isFinite(Date.parse(body.sessionExpiresAt)) ||
          Date.parse(body.sessionExpiresAt) < principal.expiresAt * 1000 ||
          Date.now() >= principal.expiresAt * 1000) throw unavailable();
      signal.throwIfAborted();
    } catch (error) {
      if (error instanceof UnauthorizedException &&
          (error.getResponse() as { code?: string }).code === 'SESSION_INVALID') throw error;
      throw unavailable();
    }
  }
}

// Current-session checks are also usable by activated discovery reads without
// borrowing an unrelated domain permission. Mutation permissions stay separate.
export class AuthSessionWriteAuthority implements MarketplaceWriteAuthority {
  private readonly current: AuthSessionCurrentAuthority;
  constructor(endpoint: string, serviceAssertion: (signal: AbortSignal) => Promise<string>,
    private readonly permissions: MarketplaceWriteAuthority) {
    this.current = new AuthSessionCurrentAuthority(endpoint, serviceAssertion);
  }
  async requireWrite(principal: Parameters<MarketplaceWriteAuthority['requireWrite']>[0],
    operation: Parameters<MarketplaceWriteAuthority['requireWrite']>[1], accessToken?: string): Promise<void> {
    const pinned = Object.freeze({ ...principal });
    await this.current.requireCurrent(pinned, accessToken);
    await this.permissions.requireWrite(pinned, operation);
    if (principal.accountId !== pinned.accountId || principal.sessionId !== pinned.sessionId ||
        principal.audience !== pinned.audience || principal.expiresAt !== pinned.expiresAt ||
        principal.authenticatedAt !== pinned.authenticatedAt) {
      throw new ServiceUnavailableException({ code: 'AUTH_UNAVAILABLE', message: 'Authentication unavailable' });
    }
  }
}
