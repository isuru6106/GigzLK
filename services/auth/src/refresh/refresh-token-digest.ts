import { createHash } from 'node:crypto';
import { parseRefreshToken } from './refresh-token';

const PURPOSE = 'gigzlk.marketplace.refresh.v1';
export const REFRESH_DIGEST_VERSION = 'gr1-sha256-v1' as const;

export type RefreshTokenDigest = Readonly<{
  version: typeof REFRESH_DIGEST_VERSION;
  digest: string;
}>;

// Format validation and digest computation only, not current credential authority.
// Future persistence must enforce versioned digest uniqueness atomically.
export function digestRefreshToken(input: unknown): RefreshTokenDigest | null {
  const token = parseRefreshToken(input);
  if (token === null) return null;

  return Object.freeze({
    version: REFRESH_DIGEST_VERSION,
    digest: createHash('sha256')
      .update(PURPOSE, 'utf8')
      .update(Buffer.from([0]))
      .update(token, 'ascii')
      .digest('hex'),
  });
}
