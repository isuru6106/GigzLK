import { randomBytes } from 'node:crypto';

const PREFIX = 'gr1.';
const ENTROPY_BYTES = 32;
const TOKEN_LENGTH = 47;

// Isolated format primitive only; parsing does not authenticate a credential.
// Hash selection, persistence and issuance remain separate reviewed work.
export function parseRefreshToken(input: unknown): string | null {
  if (
    typeof input !== 'string' ||
    input.length !== TOKEN_LENGTH ||
    !/^gr1\.[A-Za-z0-9_-]{43}$/.test(input)
  ) {
    return null;
  }

  const encoded = input.slice(PREFIX.length);
  const bytes = Buffer.from(encoded, 'base64url');

  // Node's decoder accepts nonzero unused bits; require the canonical encoding.
  if (
    bytes.length !== ENTROPY_BYTES ||
    bytes.toString('base64url') !== encoded
  ) {
    return null;
  }

  return input;
}

export function createRefreshToken(): string {
  try {
    const bytes = randomBytes(ENTROPY_BYTES);
    if (!Buffer.isBuffer(bytes) || bytes.length !== ENTROPY_BYTES) {
      throw new Error();
    }

    return PREFIX + bytes.toString('base64url');
  } catch {
    // Do not expose entropy-provider errors or secret material to callers.
    throw new Error('Refresh token generation unavailable.');
  }
}
