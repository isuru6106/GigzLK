import { randomBytes } from 'node:crypto';
import { createRefreshToken, parseRefreshToken } from './refresh-token';

jest.mock('node:crypto', () => ({ randomBytes: jest.fn() }));

const entropy = randomBytes as unknown as jest.MockedFunction<
  (size: number) => Buffer
>;
const canonical = `gr1.${'A'.repeat(43)}`;

describe('isolated refresh token format', () => {
  beforeEach(() => entropy.mockReset());

  it('encodes exactly 32 entropy bytes without padding or normalization', () => {
    const bytes = Buffer.from(Array.from({ length: 32 }, (_, i) => i));
    entropy.mockReturnValue(bytes);

    const token = createRefreshToken();

    expect(entropy).toHaveBeenCalledTimes(1);
    expect(entropy).toHaveBeenCalledWith(32);
    expect(token).toBe(`gr1.${bytes.toString('base64url')}`);
    expect(token).toHaveLength(47);
    expect(parseRefreshToken(token)).toBe(token);
  });

  it('requests fresh entropy for each generation', () => {
    entropy
      .mockReturnValueOnce(Buffer.alloc(32))
      .mockReturnValueOnce(Buffer.alloc(32, 255));

    const first = createRefreshToken();
    const second = createRefreshToken();

    expect(first).not.toBe(second);
    expect(parseRefreshToken(first)).toBe(first);
    expect(parseRefreshToken(second)).toBe(second);
    expect(entropy).toHaveBeenCalledTimes(2);
  });

  it.each([
    undefined,
    null,
    42,
    {},
    Buffer.alloc(32),
    '',
    'A'.repeat(43),
    canonical.replace('gr1.', 'gr2.'),
    canonical.replace('gr1.', 'GR1.'),
    canonical.slice(0, -1),
    `${canonical}A`,
    `${canonical}=`,
    ` ${canonical}`,
    `${canonical} `,
    `${canonical}\n`,
    `${canonical.slice(0, -1)}\n`,
    `${canonical.slice(0, -1)}\0`,
    `gr1.+${'A'.repeat(42)}`,
    `gr1./${'A'.repeat(42)}`,
    `gr1.${'A'.repeat(42)}é`,
    'A'.repeat(100_000),
  ])('rejects malformed input case %#', (input: unknown) => {
    expect(parseRefreshToken(input)).toBeNull();
    expect(entropy).not.toHaveBeenCalled();
  });

  it('rejects alternate encodings with nonzero unused bits', () => {
    const alias = `gr1.${'A'.repeat(42)}B`;
    expect(Buffer.from(alias.slice(4), 'base64url')).toEqual(Buffer.alloc(32));
    expect(parseRefreshToken(alias)).toBeNull();
    expect(parseRefreshToken(canonical)).toBe(canonical);
  });

  it('fails closed with a generic error if the entropy provider throws', () => {
    entropy.mockImplementation(() => {
      throw new Error(`provider failure containing ${canonical}`);
    });

    expect(createRefreshToken).toThrow('Refresh token generation unavailable.');
    expect(entropy).toHaveBeenCalledTimes(1);
  });

  it.each([0, 31, 33])('rejects an entropy result of %i bytes', (size) => {
    entropy.mockReturnValue(Buffer.alloc(size));
    expect(createRefreshToken).toThrow('Refresh token generation unavailable.');
  });
});
