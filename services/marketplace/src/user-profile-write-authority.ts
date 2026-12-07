import { ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import { parseStrictJsonObject, type MarketplaceWriteAuthority } from './marketplace-access';

export class UserProfileWriteAuthority implements MarketplaceWriteAuthority {
  private readonly endpoint: URL;

  constructor(
    endpoint: string,
    private readonly assertion: (signal: AbortSignal) => Promise<string>,
  ) {
    const url = new URL(endpoint);
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
        url.pathname !== '/internal/v1/users/eligibility' ||
        url.username || url.password || url.search || url.hash) {
      throw new Error('Invalid User eligibility endpoint');
    }
    this.endpoint = url;
  }

  async requireWrite(
    principal: Parameters<MarketplaceWriteAuthority['requireWrite']>[0],
    operation: Parameters<MarketplaceWriteAuthority['requireWrite']>[1],
  ): Promise<void> {
    const unavailable = () => new ServiceUnavailableException({
      code: 'USER_UNAVAILABLE', message: 'Profile eligibility unavailable',
    });
    // Existing records remain accessible after profile withdrawal, subject to Auth.
    // Reading one's retained history does not require an active publisher profile.
    // AuthSessionWriteAuthority independently validates the current user session.
    if (operation === 'READ_OWN_JOBS' || operation === 'READ_APPLICATIONS' || operation === 'WITHDRAW_APPLICATION') return;
    if (!['PUBLISH_JOB', 'SUBMIT_APPLICATION', 'REVIEW_APPLICATIONS'].includes(operation)) throw unavailable();
    const accountId = principal.accountId;
    const kind = operation === 'SUBMIT_APPLICATION' ? 'WORKER' : 'PUBLISHER';
    const signal = AbortSignal.timeout(3000);
    let eligible: boolean;
    try {
      const assertion = await this.assertion(signal);
      signal.throwIfAborted();
      if (assertion.length > 4096 ||
          !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(assertion)) throw unavailable();
      const response = await fetch(this.endpoint, {
        method: 'POST', redirect: 'error', signal,
        headers: { Authorization: 'Bearer ' + assertion,
          'Content-Type': 'application/json', 'Accept-Encoding': 'identity' },
        body: JSON.stringify({ accountId, kind }),
      });
      const reader = response.body?.getReader();
      if (!reader) throw unavailable();
      const chunks: Buffer[] = [];
      let size = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.length;
          if (size > 8192) {
            void reader.cancel().catch(() => undefined);
            throw unavailable();
          }
          chunks.push(Buffer.from(value));
        }
      } finally {
        reader.releaseLock();
      }
      const body = parseStrictJsonObject(Buffer.concat(chunks));
      if (response.status !== 200 || body.accountId !== accountId || body.kind !== kind ||
          typeof body.eligible !== 'boolean' ||
          !(body.revision === null || (typeof body.revision === 'number' &&
            Number.isSafeInteger(body.revision) && body.revision > 0)) ||
          (body.eligible && body.revision === null)) throw unavailable();
      signal.throwIfAborted();
      eligible = body.eligible;
    } catch {
      throw unavailable();
    }
    if (!eligible) {
      throw new ForbiddenException({
        code: 'PROFILE_INELIGIBLE', message: 'An active profile is required for this operation',
      });
    }
  }
}
