// Template checks use fresh disposable public keys, never a committed private key.
import { generateKeyPairSync } from 'node:crypto';
import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  unlinkSync,
  rmdirSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { loadTrustedAssertionIssuers } from './assertion-key-config';
import { RecoveryRestoreAuthority } from '../recovery-runtime/recovery-store';
describe('reviewed Operations assertion template', () => {
  it('requires a real public key and grants no restore or new consumer identity', () => {
    const template = readFileSync(
      join(
        process.cwd(),
        'config/examples/operations-assertion-keys.template.json',
      ),
      'utf8',
    ).replace(/^\uFEFF/, '');
    const directory = mkdtempSync(join(tmpdir(), 'gigzlk-key-template-')),
      file = join(directory, 'keys.json');
    try {
      writeFileSync(file, template, { flag: 'wx' });
      expect(() => loadTrustedAssertionIssuers(file)).toThrow();
      const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
      const value = JSON.parse(template) as { keys: { pem: string }[] }[];
      value[0].keys[0].pem = pair.publicKey
        .export({ format: 'pem', type: 'spki' })
        .toString();
      writeFileSync(file, JSON.stringify(value));
      const trusted = loadTrustedAssertionIssuers(file);
      expect([...trusted.keys()]).toEqual([
        'urn:gigzlk:local:service:operations',
      ]);
      expect(trusted.get('urn:gigzlk:local:service:operations')?.audience).toBe(
        'urn:gigzlk:local:auth',
      );
      expect(() =>
        new RecoveryRestoreAuthority().assertCurrent('test'),
      ).toThrow();
    } finally {
      unlinkSync(file);
      rmdirSync(directory);
    }
  });
});
