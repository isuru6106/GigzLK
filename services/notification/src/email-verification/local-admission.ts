import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { createPublicKey, verify, constants, randomUUID } from 'node:crypto';
import { visit } from 'jsonc-parser';
import type { DatabaseService } from '../database.service';
import type { Prisma } from '../generated/prisma/client';
import type {
  NotificationAdmission,
  NotificationAdmissionPorts,
} from './phase3-composition';
import type { NotificationOperation } from './notification-service-auth';

type Producer = {
  issuer: string;
  subject: string;
  audience: string;
  caller_id: string;
  kid: string;
  public_key: string;
  revision: number;
  expires_at: number;
  revoked_at: Date | null;
};
type Grant = { revision: number; expires_at: number; revoked_at: Date | null };
const denied = () =>
  new UnauthorizedException({
    code: 'SERVICE_AUTH_INVALID',
    message: 'Service authentication is invalid',
  });
function decode(part: string, max: number): Record<string, unknown> {
  const bytes = Buffer.from(part, 'base64url');
  if (bytes.toString('base64url') !== part || bytes.length > max)
    throw denied();
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes),
    value: unknown = JSON.parse(text);
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw denied();
  const stack: Set<string>[] = [];
  visit(
    text,
    {
      onObjectBegin() {
        stack.push(new Set());
      },
      onObjectProperty(k) {
        const keys = stack.at(-1);
        if (!keys || keys.has(k)) throw denied();
        keys.add(k);
      },
      onObjectEnd() {
        stack.pop();
      },
      onError() {
        throw denied();
      },
    },
    { disallowComments: true, allowTrailingComma: false },
  );
  return value as Record<string, unknown>;
}
function parts(proof: string) {
  if (
    !/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(proof) ||
    proof.length > 4103
  )
    throw denied();
  const token = proof.slice(7),
    [h, p, s] = token.split('.'),
    header = decode(h, 512),
    claims = decode(p, 2048);
  if (
    Object.keys(header).sort().join() !== 'alg,kid,typ' ||
    header.alg !== 'RS256' ||
    header.typ !== 'gigzlk-service-assertion+jwt' ||
    typeof header.kid !== 'string' ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(header.kid) ||
    typeof claims.iss !== 'string' ||
    typeof claims.sub !== 'string' ||
    typeof claims.aud !== 'string' ||
    typeof claims.jti !== 'string' ||
    !/^[0-9a-f]{32}$/.test(claims.jti) ||
    !Number.isSafeInteger(claims.iat) ||
    !Number.isSafeInteger(claims.exp)
  )
    throw denied();
  const signature = Buffer.from(s, 'base64url');
  if (signature.toString('base64url') !== s) throw denied();
  return { header, claims, signature, input: h + '.' + p };
}
export function createLocalNotificationAdmission(
  env: NodeJS.ProcessEnv,
  database: Pick<DatabaseService, '$transaction'>,
): NotificationAdmissionPorts | undefined {
  if (
    env.NOTIFICATION_LOCAL_BINDINGS === undefined ||
    env.NOTIFICATION_LOCAL_BINDINGS === 'false'
  )
    return undefined;
  const epoch = env.NOTIFICATION_LOCAL_EPOCH;
  const gate = () => {
    if (
      process.env.NODE_ENV === 'production' ||
      !['test', 'development'].includes(env.NODE_ENV ?? '') ||
      env.NOTIFICATION_LOCAL_BINDINGS !== 'LOCAL_E2E_V1' ||
      env.NOTIFICATION_ACCEPTING_COMPOSITION !== 'true' ||
      env.NOTIFICATION_INTERNAL_API_ENABLED !== 'true' ||
      env.NOTIFICATION_RUNTIME_PROFILE !== 'REVIEWED_NON_PRODUCTION' ||
      !epoch ||
      !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(epoch)
    )
      throw Error('Local Notification binding unavailable');
  };
  gate();
  const admitted = new Map<
    string,
    {
      issuer: string;
      producer: Producer;
      grant: Grant;
      operation: NotificationOperation;
      admission: NotificationAdmission;
    }
  >();
  const read = async (
    tx: Prisma.TransactionClient,
    issuer: string,
    operation: NotificationOperation,
  ) => {
    const roles = await tx.$queryRaw<
      Array<{ safe: boolean }>
    >`SELECT current_user='local_e2e_notification_authority' AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)
      AND NOT has_schema_privilege(current_user,current_schema(),'CREATE')
      AND NOT has_any_column_privilege(current_user,'notification_local_producer','INSERT,UPDATE') AND NOT has_table_privilege(current_user,'notification_local_producer','DELETE,TRUNCATE')
      AND NOT has_any_column_privilege(current_user,'notification_local_grant','INSERT,UPDATE') AND NOT has_table_privilege(current_user,'notification_local_grant','DELETE,TRUNCATE')
      AND NOT has_any_column_privilege(current_user,'notification_local_control','INSERT,UPDATE') AND NOT has_table_privilege(current_user,'notification_local_control','DELETE,TRUNCATE')
      AND NOT has_table_privilege(current_user,'notification_local_replay','UPDATE,DELETE,TRUNCATE') AS safe FROM pg_roles WHERE rolname=current_user`;
    if (!roles[0]?.safe)
      throw Error('Restricted Notification authority role required');
    const controls = await tx.$queryRaw<
      Array<{
        enabled: boolean;
        epoch: string;
        max_replays: number;
        now: number;
      }>
    >`SELECT enabled,epoch::text,max_replays,(extract(epoch from clock_timestamp())*1000)::float8 AS now FROM notification_local_control WHERE id=1`;
    const control = controls[0];
    if (!control?.enabled || control.epoch !== epoch)
      throw new ForbiddenException('Notification control unavailable');
    const producers = await tx.$queryRaw<
      Producer[]
    >`SELECT issuer,subject,audience,caller_id,kid,public_key,revision,(extract(epoch from expires_at)*1000)::float8 AS expires_at,revoked_at FROM notification_local_producer WHERE issuer=${issuer}`;
    const grants = await tx.$queryRaw<
      Grant[]
    >`SELECT revision,(extract(epoch from expires_at)*1000)::float8 AS expires_at,revoked_at FROM notification_local_grant WHERE issuer=${issuer} AND operation=${operation}`;
    const producer = producers[0],
      grant = grants[0];
    if (
      !producer ||
      !grant ||
      producer.revoked_at ||
      grant.revoked_at ||
      producer.expires_at <= control.now ||
      grant.expires_at <= control.now
    )
      throw new ForbiddenException('Notification grant unavailable');
    return { control, producer, grant };
  };
  return Object.freeze({
    async admit(
      proof: string,
      operation: NotificationOperation,
      signal: AbortSignal,
    ) {
      gate();
      signal.throwIfAborted();
      let token: ReturnType<typeof parts>;
      try {
        token = parts(proof);
      } catch {
        throw denied();
      }
      const result = await database.$transaction(
        async (tx) => {
          // Serialize replay-capacity reservation without granting UPDATE on
          // owner-managed control/grant rows. ReadCommitted reads after the wait.
          await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(70835201::bigint)`;
          const state = await read(tx, token.claims.iss as string, operation),
            p = state.producer,
            c = token.claims;
          if (
            c.sub !== p.subject ||
            c.aud !== p.audience ||
            p.audience !== 'urn:gigzlk:local:notification' ||
            token.header.kid !== p.kid ||
            !p.public_key.startsWith('-----BEGIN PUBLIC KEY-----') ||
            p.public_key.length > 8192
          )
            throw denied();
          const key = createPublicKey(p.public_key);
          if (
            key.type !== 'public' ||
            key.asymmetricKeyType !== 'rsa' ||
            (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048 ||
            !verify(
              'sha256',
              Buffer.from(token.input, 'ascii'),
              { key, padding: constants.RSA_PKCS1_PADDING },
              token.signature,
            )
          )
            throw denied();
          const now = state.control.now / 1000,
            iat = c.iat as number,
            exp = c.exp as number;
          if (
            iat < 0 ||
            exp <= iat ||
            exp - iat > 60 ||
            iat > now + 5 ||
            now - iat > 65 ||
            now >= exp
          )
            throw denied();
          const count = await tx.$queryRaw<
            Array<{ n: bigint }>
          >`SELECT count(*) AS n FROM notification_local_replay`;
          if (count[0].n >= BigInt(state.control.max_replays))
            throw Error('Notification replay capacity unavailable');
          gate();
          signal.throwIfAborted();
          await tx.$executeRaw`INSERT INTO notification_local_replay(issuer,jti,expires_at) VALUES(${p.issuer},${c.jti as string},${new Date(exp * 1000)})`;
          return {
            ...state,
            expiresAt: Math.floor(
              Math.min(exp * 1000, p.expires_at, state.grant.expires_at),
            ),
          };
        },
        { isolationLevel: 'ReadCommitted' },
      );
      gate();
      signal.throwIfAborted();
      for (const [key, value] of admitted)
        if (value.admission.expiresAt <= Date.now()) admitted.delete(key);
      if (admitted.size >= 1024)
        throw Error('Notification admission capacity unavailable');
      const admission = Object.freeze({
        callerId: result.producer.caller_id,
        registrationRevision: randomUUID(),
        expiresAt: result.expiresAt,
      });
      admitted.set(admission.registrationRevision, {
        issuer: result.producer.issuer,
        producer: result.producer,
        grant: result.grant,
        operation,
        admission,
      });
      return admission;
    },
    async current(
      admission: NotificationAdmission,
      operation: NotificationOperation,
      signal: AbortSignal,
    ) {
      gate();
      signal.throwIfAborted();
      const original = admitted.get(admission.registrationRevision);
      if (
        !original ||
        original.operation !== operation ||
        original.admission.callerId !== admission.callerId ||
        original.admission.expiresAt !== admission.expiresAt
      )
        throw new ForbiddenException('Notification admission unavailable');
      await database.$transaction(async (tx) => {
        const { control, producer, grant } = await read(
          tx,
          original.issuer,
          operation,
        );
        if (
          control.now >= admission.expiresAt ||
          producer.revision !== original.producer.revision ||
          producer.caller_id !== admission.callerId ||
          producer.subject !== original.producer.subject ||
          producer.audience !== original.producer.audience ||
          producer.kid !== original.producer.kid ||
          producer.public_key !== original.producer.public_key ||
          grant.revision !== original.grant.revision
        )
          throw new ForbiddenException('Notification grant changed');
      });
      gate();
      signal.throwIfAborted();
    },
  });
}
