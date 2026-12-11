import { readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';

export const OWNED_JOINT_PROFILE =
  'JNP-CANCEL-01/OWNED_PREINITIALIZED_POSTGRES_VERIFICATION_V1' as const;
export type AttachmentContract =
  'AUTH_ADMISSION_CANCEL' | 'BFF_CUSTODY' | 'MARKETPLACE_LISTING';
type FixtureConnection = Readonly<{
  host: string;
  port: number;
  database: string;
  user: string;
}>;
export type OwnedJointConfiguration = Readonly<{
  experiment: 'JNP-CANCEL-01';
  environmentKind: 'OWNED_DISPOSABLE_TEST';
  profile: typeof OWNED_JOINT_PROFILE;
  nonce: string;
  directory: string;
  auth: FixtureConnection;
  bff: FixtureConnection;
  persistence: Readonly<{
    writer: FixtureConnection;
    operator: FixtureConnection;
    listingWriter: FixtureConnection;
    marketplace: FixtureConnection;
  }>;
}>;
// Attachment implementation readiness is NOT environment activation. This
// assessor is imported only by explicit owned verification compositions. Owned
// fixture metadata is accidental-misconfiguration protection, NOT authorization
// or a database/authority/TLS probe. All real adapter checks still execute.
// It never creates grants, services, transport trust or browser readiness.
function ownedConfiguration(
  configuration?: OwnedJointConfiguration,
): configuration is OwnedJointConfiguration {
  let ready = false;
  try {
    const c = configuration;
    if (
      !c ||
      c.experiment !== 'JNP-CANCEL-01' ||
      c.environmentKind !== 'OWNED_DISPOSABLE_TEST' ||
      c.profile !== OWNED_JOINT_PROFILE ||
      !/^[a-f0-9]{16}$/.test(c.nonce)
    )
      throw Error();
    const directory = realpathSync(c.directory),
      temporary = realpathSync(tmpdir());
    if (
      dirname(directory) !== temporary ||
      !/^gigzlk-jnp-cancel-01-[A-Za-z0-9]+$/.test(basename(directory))
    )
      throw Error();
    const marker = JSON.parse(
      readFileSync(join(directory, 'experiment.json'), 'utf8'),
    );
    if (marker.experiment !== c.experiment || marker.nonce !== c.nonce)
      throw Error();
    const connections: [FixtureConnection, string, string][] = [
      [c.auth, 'jnp_auth_', 'auth_runtime'],
      [c.bff, 'jnp_bff_', 'bff_joint_runtime'],
      [c.persistence.writer, 'jnp_fence_', 'jnp_fence_writer'],
      [c.persistence.operator, 'jnp_fence_', 'jnp_fence_operator'],
      [c.persistence.listingWriter, 'jnp_listing_fence_', 'jnp_fence_writer'],
      [
        c.persistence.marketplace,
        'jnp_marketplace_',
        'marketplace_joint_runtime',
      ],
    ];
    if (
      !Number.isSafeInteger(c.auth.port) ||
      c.auth.port < 1 ||
      c.auth.port > 65535 ||
      connections.some(
        ([p, prefix, role]) =>
          p.host !== '127.0.0.1' ||
          p.port !== c.auth.port ||
          p.database !== prefix + c.nonce ||
          p.user !== role,
      )
    )
      throw Error();
    ready = true;
  } catch {
    /* Missing/invalid/unapproved configuration stays denying. */
  }
  return ready;
}
function status(domainAttachmentReady: boolean) {
  return Object.freeze({
    profile: domainAttachmentReady ? OWNED_JOINT_PROFILE : null,
    domainAttachmentReady,
    readinessScope: 'OWNED_VERIFICATION_ONLY' as const,
    deploymentReady: false as const,
    environmentActivated: false as const,
    activationAuthorized: false as const,
    assertAttachment(contract: AttachmentContract) {
      if (
        !domainAttachmentReady ||
        ![
          'AUTH_ADMISSION_CANCEL',
          'BFF_CUSTODY',
          'MARKETPLACE_LISTING',
        ].includes(contract)
      )
        throw Error('Attachment profile unavailable');
    },
    assertEnvironmentActivation(): never {
      throw Error(
        'Environment activation is not authorized by attachment readiness',
      );
    },
  });
}
// A static configuration or caller boolean cannot claim initialized readiness.
export function assessJointAttachment(
  _configuration?: OwnedJointConfiguration,
) {
  return status(false);
}
function configurationBinding(c: OwnedJointConfiguration) {
  return JSON.stringify([
    c.experiment,
    c.environmentKind,
    c.profile,
    c.nonce,
    realpathSync(c.directory),
    ...[
      c.auth,
      c.bff,
      c.persistence.writer,
      c.persistence.operator,
      c.persistence.listingWriter,
      c.persistence.marketplace,
    ].map((p) => [p.host, p.port, p.database, p.user]),
  ]); // Deliberately excludes credentials.
}
export async function prepareOwnedJointAttachment(
  configuration?: OwnedJointConfiguration,
  initialize?: () => Promise<void>,
) {
  if (!ownedConfiguration(configuration) || typeof initialize !== 'function')
    return status(false);
  try {
    const original = configurationBinding(configuration);
    const initialized = initialize(); // Trusted owner startup/read-only probe, outside request/SQL locks.
    if (!initialized || typeof initialized.then !== 'function') return status(false);
    await initialized;
    return status(
      ownedConfiguration(configuration) &&
        configurationBinding(configuration) === original,
    );
  } catch {
    return status(false);
  }
}
