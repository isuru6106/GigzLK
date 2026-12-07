import { createHash } from 'node:crypto';
import {
  createPasswordResetProof,
  digestPasswordResetProof,
} from './password-reset-proof';

describe('isolated reset credential primitive', () => {
  const token = 'gpr1.' + Buffer.alloc(32).toString('base64url');
  it('generates independent canonical 256-bit credentials', () => {
    const first = createPasswordResetProof();
    expect(first).not.toBe(createPasswordResetProof());
    expect(first).toHaveLength(48);
    expect(digestPasswordResetProof(first)).not.toBeNull();
  });
  it('hashes the exact purpose, zero separator and canonical token', () => {
    expect(digestPasswordResetProof(token)).toEqual({
      version: 'gpr1-sha256-v1',
      digest: createHash('sha256')
        .update('gigzlk.marketplace.password-reset.v1\0' + token)
        .digest('hex'),
    });
  });
  it.each([
    undefined,
    null,
    '',
    42,
    token + '=',
    token + '\n',
    token.replace('gpr1.', 'gr1.'),
    token.slice(0, -1) + 'B',
  ])('rejects malformed or noncanonical input %p', (value) => {
    expect(digestPasswordResetProof(value)).toBeNull();
  });
});
