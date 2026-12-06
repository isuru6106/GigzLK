import { canonicalInboxJson, inboxFingerprint } from './inbox-fingerprint';

describe('internal inbox fingerprint v1', () => {
  it('ignores object order, preserves array order and field values', () => {
    expect(
      inboxFingerprint(
        canonicalInboxJson({ b: [1, 2], a: { z: null, y: true } }),
      ),
    ).toBe(
      inboxFingerprint(
        canonicalInboxJson({ a: { y: true, z: null }, b: [1, 2] }),
      ),
    );
    expect(inboxFingerprint(canonicalInboxJson([1, 2]))).not.toBe(
      inboxFingerprint(canonicalInboxJson([2, 1])),
    );
    expect(inboxFingerprint(canonicalInboxJson({ a: 1 }))).not.toBe(
      inboxFingerprint(canonicalInboxJson({ a: '1' })),
    );
  });
  it('rejects lossy/non-JSON values, sparse arrays, accessors and cycles', () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    for (const input of [
      undefined,
      NaN,
      Infinity,
      1n,
      new Date(),
      { a: undefined },
      Array(2),
      cyclic,
      Number.MAX_SAFE_INTEGER + 1,
      Object.defineProperty({}, 'x', { enumerable: true, get: () => 1 }),
      Object.defineProperty([1], '0', { enumerable: true, get: () => 1 }),
    ]) {
      expect(() => canonicalInboxJson(input)).toThrow();
    }
  });
  it('bounds encoded size and depth', () => {
    expect(() => canonicalInboxJson('x'.repeat(65536))).toThrow(
      'EVENT_TOO_LARGE',
    );
    let deep: unknown = null;
    for (let i = 0; i < 34; i++) deep = [deep];
    expect(() => canonicalInboxJson(deep)).toThrow('EVENT_TOO_COMPLEX');
  });
});
