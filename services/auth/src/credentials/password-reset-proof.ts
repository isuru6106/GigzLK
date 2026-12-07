import { createHash, randomBytes } from 'node:crypto';

export const RESET_DIGEST_VERSION = 'gpr1-sha256-v1' as const;

// Candidate internal reset format, not an accepted live delivery/wire contract.
export function createPasswordResetProof(): string {
  try {
    const bytes = randomBytes(32);
    if (!Buffer.isBuffer(bytes) || bytes.length !== 32) throw new Error();
    return 'gpr1.' + bytes.toString('base64url');
  } catch {
    throw new Error('Reset proof generation unavailable.');
  }
}

export function digestPasswordResetProof(
  input: unknown,
): Readonly<{ version: typeof RESET_DIGEST_VERSION; digest: string }> | null {
  if (
    typeof input !== 'string' ||
    input.length !== 48 ||
    !/^gpr1\.[A-Za-z0-9_-]{43}$/.test(input)
  )
    return null;
  const bytes = Buffer.from(input.slice(5), 'base64url');
  if (bytes.length !== 32 || bytes.toString('base64url') !== input.slice(5))
    return null;
  return Object.freeze({
    version: RESET_DIGEST_VERSION,
    digest: createHash('sha256')
      .update('gigzlk.marketplace.password-reset.v1', 'utf8')
      .update(Buffer.from([0]))
      .update(input, 'ascii')
      .digest('hex'),
  });
}
