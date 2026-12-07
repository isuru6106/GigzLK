import {
  parseRecoveryCancel,
  parseUtcMilliseconds,
  parseBoundedJson,
} from './recovery-wire';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
describe('recovery wire candidate', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const value = {
    grantId: id,
    grantVersion: 1,
    reference: {
      callerIssuer: 'urn:test:bff',
      audience: 'MARKETPLACE',
      contextBinding: 'context',
      namespaceId: id,
      epoch: id,
      attemptComponent: id,
    },
  };
  const bytes = Buffer.from(JSON.stringify(value));
  it('accepts only canonical exact server-only scope and returns immutable snapshots', () => {
    const parsed = parseRecoveryCancel(bytes, 4096);
    expect(parsed).toEqual(value);
    expect(Object.isFrozen(parsed.reference)).toBe(true);
  });
  it('accepts the consumer fixture without introducing browser proof fields', () => {
    const fixture = readFileSync(
      join(__dirname, '../../test/fixtures/recovery-cancel-v1.json'),
    );
    expect(parseRecoveryCancel(fixture, 4096).reference.contextBinding).toBe(
      'synthetic-original-context',
    );
  });
  it.each([
    '{"x":1,"x":2}',
    '{"x":{/*comment*/}}',
    '{"x":1,}',
    '[1]',
    '{} trailing',
  ])('rejects ambiguous JSON %s', (text) => {
    expect(() => parseBoundedJson(Buffer.from(text), 4096)).toThrow();
  });
  it.each([
    { accessToken: 'secret' },
    { grantId: id.toUpperCase().replace('1111', 'AAAA') },
    { grantVersion: 0 },
    { grantVersion: '1' },
    { reference: { ...value.reference, audience: 'marketplace' } },
    { reference: { ...value.reference, password: 'secret' } },
  ])('rejects invalid fields %p', (change) => {
    expect(() =>
      parseRecoveryCancel(
        Buffer.from(JSON.stringify({ ...value, ...change })),
        4096,
      ),
    ).toThrow();
  });
  it('enforces byte limits and UTF-8', () => {
    expect(() => parseRecoveryCancel(bytes, bytes.length - 1)).toThrow();
    expect(() => parseRecoveryCancel(Buffer.from([255]), 4096)).toThrow();
  });
  it('serializes timestamps canonically at millisecond precision', () => {
    expect(parseUtcMilliseconds('2026-12-07T10:20:30.123Z').toISOString()).toBe(
      '2026-12-07T10:20:30.123Z',
    );
  });
  it.each([
    '2026-02-30T00:00:00.000Z',
    '2026-12-07T10:20:30Z',
    '2026-12-07T10:20:30.123456Z',
    '2026-12-07T10:20:30.123+00:00',
    123,
  ])('rejects noncanonical timestamp %p', (value) =>
    expect(() => parseUtcMilliseconds(value)).toThrow(),
  );
});
