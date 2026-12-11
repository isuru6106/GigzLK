import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  assessJointAttachment,
  prepareOwnedJointAttachment,
  OWNED_JOINT_PROFILE,
  type OwnedJointConfiguration,
} from '../src/domain/attachment-readiness.ts';
function owned(): OwnedJointConfiguration {
  const nonce = '0123456789abcdef',
    directory = mkdtempSync(join(tmpdir(), 'gigzlk-jnp-cancel-01-'));
  writeFileSync(
    join(directory, 'experiment.json'),
    JSON.stringify({ experiment: 'JNP-CANCEL-01', nonce }),
  );
  const connection = (prefix: string, user: string) => ({
    host: '127.0.0.1',
    port: 15432,
    database: prefix + nonce,
    user,
  });
  return {
    experiment: 'JNP-CANCEL-01',
    environmentKind: 'OWNED_DISPOSABLE_TEST',
    profile: OWNED_JOINT_PROFILE,
    nonce,
    directory,
    auth: connection('jnp_auth_', 'auth_runtime'),
    bff: connection('jnp_bff_', 'bff_joint_runtime'),
    persistence: {
      writer: connection('jnp_fence_', 'jnp_fence_writer'),
      operator: connection('jnp_fence_', 'jnp_fence_operator'),
      listingWriter: connection('jnp_listing_fence_', 'jnp_fence_writer'),
      marketplace: connection('jnp_marketplace_', 'marketplace_joint_runtime'),
    },
  };
}
test('only initialized named owned-disposable attachment profile is ready; readiness never authorizes activation', async () => {
  const c = owned();
  assert.equal(assessJointAttachment(c).domainAttachmentReady, false);
  const result = await prepareOwnedJointAttachment(c, async () => {});
  assert.equal(result.domainAttachmentReady, true);
  for (const contract of [
    'AUTH_ADMISSION_CANCEL',
    'BFF_CUSTODY',
    'MARKETPLACE_LISTING',
  ] as const)
    result.assertAttachment(contract);
  assert.equal(result.activationAuthorized, false);
  assert.equal(result.environmentActivated, false);
  assert.throws(() => result.assertEnvironmentActivation());
  assert.ok(Object.isFrozen(result));
});
test('unconfigured, production, shared, forged ownership and elevated-role profiles remain denying', async () => {
  const c = owned();
  for (const invalid of [
    undefined,
    { ...c, environmentKind: 'PRODUCTION' },
    { ...c, environmentKind: 'SHARED_DEVELOPMENT' },
    { ...c, nonce: 'bad' },
    { ...c, profile: 'caller-approval' },
    { ...c, auth: { ...c.auth, host: 'db.production' } },
    { ...c, auth: { ...c.auth, user: 'jnp_migration_owner' } },
    { ...c, bff: { ...c.bff, port: 5432 } },
    { ...c, directory: tmpdir() },
  ]) {
    let called = false;
    const result = await prepareOwnedJointAttachment(
      invalid as OwnedJointConfiguration | undefined,
      async () => {
        called = true;
      },
    );
    assert.equal(result.domainAttachmentReady, false);
    assert.equal(called, false);
    assert.throws(() => result.assertAttachment('AUTH_ADMISSION_CANCEL'));
    assert.throws(() => result.assertEnvironmentActivation());
  }
});
test('readiness exports no connection details or grant capability and cannot accept another namespace', async () => {
  const result = await prepareOwnedJointAttachment(owned(), async () => {});
  const serialized = JSON.stringify(result);
  assert.ok(!serialized.includes('auth_runtime'));
  assert.ok(!serialized.includes('127.0.0.1'));
  assert.throws(() =>
    result.assertAttachment('CANCEL_LOGIN' as 'AUTH_ADMISSION_CANCEL'),
  );
});
test('pending, failed or missing owner initialization cannot report attachment readiness', async () => {
  const c = owned();
  let release!: () => void;
  const initialized = new Promise<void>((resolve) => {
    release = resolve;
  });
  let returned = false;
  const pending = prepareOwnedJointAttachment(c, () => initialized).then(
    (value) => {
      returned = true;
      return value;
    },
  );
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(returned, false);
  assert.equal(assessJointAttachment(c).domainAttachmentReady, false);
  release();
  assert.equal((await pending).domainAttachmentReady, true);
  assert.equal((await prepareOwnedJointAttachment(c, (() => true) as unknown as () => Promise<void>)).domainAttachmentReady, false);
  assert.equal(
    (await prepareOwnedJointAttachment(c)).domainAttachmentReady,
    false,
  );
  assert.equal(
    (
      await prepareOwnedJointAttachment(c, () =>
        Promise.reject(Error('Unavailable')),
      )
    ).domainAttachmentReady,
    false,
  );
});
test('a different otherwise-owned configuration cannot replace the initialization binding', async () => {
  const c = owned();
  const moved = (p: typeof c.auth) => ({ ...p, port: p.port + 1 });
  const result = await prepareOwnedJointAttachment(c, async () => {
    Object.assign(c, {
      auth: moved(c.auth),
      bff: moved(c.bff),
      persistence: {
        writer: moved(c.persistence.writer),
        operator: moved(c.persistence.operator),
        listingWriter: moved(c.persistence.listingWriter),
        marketplace: moved(c.persistence.marketplace),
      },
    });
  });
  assert.equal(result.domainAttachmentReady, false);
  assert.throws(() => result.assertEnvironmentActivation());
});
