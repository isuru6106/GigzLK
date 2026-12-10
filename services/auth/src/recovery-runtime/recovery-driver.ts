import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import type { PoolClient, QueryConfig } from 'pg';
import { PrismaClient } from '../generated/prisma/client';
import type { Prisma } from '../generated/prisma/client';
import { admissionUnavailable } from '../sessions/auth-admission-lock';
import type { RecoveryConfig } from './recovery-config';
import { RecoveryDeadline } from './recovery-deadline';
import type {
  bindRecoveryLifecycle,
  RecoverySettlement,
} from './recovery-lifecycle';
import { text } from './recovery-wire';
import {
  snapshotRecoveryReceipt,
  writeRecoveryReceipt,
} from './recovery-receipt';
import type { RecoveryReceipt } from './recovery-receipt';

type SyncLifecycle = ReturnType<typeof bindRecoveryLifecycle>;
export type RecoveryDriverLifecycle = Omit<
  SyncLifecycle,
  'enterTransaction' | 'settleTransaction' | 'uncertain'
> & {
  enterTransaction(): void | Promise<void>;
  settleTransaction(value: RecoverySettlement): void | Promise<void>;
  uncertain(): void | Promise<void>;
};
type Lifecycle = RecoveryDriverLifecycle;
type Outcome = 'UNCONFIRMED' | RecoverySettlement['kind'];
type Query = string | QueryConfig<unknown[]>;
export type RecoveryDriverExecutor = Readonly<{
  lifecycle: Lifecycle;
  run<T>(
    run: (tx: Prisma.TransactionClient) => Promise<T>,
    limits: { maxWait: number; timeout: number },
  ): Promise<T>;
  status(): Readonly<{
    used: boolean;
    submitted: boolean;
    outcome: Outcome;
    pending: number;
  }>;
}>;

// EXPLICIT isolated-composition factory, never installed by DatabaseService or
// AppModule. Pools/authority/phase are trusted server-side dependencies. This is
// not an accepting restore authority, a provisioning endpoint or an SQL sandbox.
export function createRecoveryDriverExecutor(
  options: Readonly<{
    pool: Pool;
    expectedRole: string;
    expectedDatabase: string;
    config: RecoveryConfig;
    lifecycle: Lifecycle;
    receiverDeadline: RecoveryDeadline;
    // Current min(phase, permit minus margin), owned by independent composition.
    executionBudget: Readonly<{ remainingMs(): number }>;
    afterCommit(): void;
    receipt?: RecoveryReceipt;
  }>,
): RecoveryDriverExecutor {
  if (
    !(options.pool instanceof Pool) ||
    !text(options.expectedRole) ||
    !text(options.expectedDatabase) ||
    typeof options.executionBudget?.remainingMs !== 'function' ||
    typeof options.afterCommit !== 'function'
  )
    throw admissionUnavailable();
  const lifecycle = options.lifecycle;
  const expectedRole = options.expectedRole,
    expectedDatabase = options.expectedDatabase;
  const budgets = Object.freeze({ ...options.config.budgets });
  const receiver = options.receiverDeadline;
  const externalRemaining = options.executionBudget.remainingMs.bind(
    options.executionBudget,
  );
  const afterCommit = options.afterCommit.bind(options);
  const domainReceipt =
    options.receipt && snapshotRecoveryReceipt(options.receipt);
  const receipt = 'pg:' + randomUUID();
  const pending = new Set<Promise<unknown>>();
  let used = false,
    submitted = false,
    closing = false,
    began = false,
    entered = false;
  let outcome: Outcome = 'UNCONFIRMED';
  let physical: PoolClient | undefined,
    released = false;
  let connectionError = false;
  const onConnectionError = () => {
    connectionError = true;
  };
  let effective: RecoveryDeadline | undefined;
  const remaining = () => {
    const external: unknown = externalRemaining();
    if (
      typeof external !== 'number' ||
      !Number.isFinite(external) ||
      external <= 0
    ) {
      if (
        external &&
        typeof (external as { then?: unknown }).then === 'function'
      )
        void Promise.resolve(external).catch(() => {});
      throw admissionUnavailable();
    }
    return Math.floor(
      Math.min(
        receiver.remainingMs(),
        external,
        effective?.remainingMs() ?? budgets.transactionMs,
      ),
    );
  };
  const check = () => {
    if (connectionError || remaining() < 1) throw admissionUnavailable();
  };
  const track = <T>(promise: Promise<T>): Promise<T> => {
    pending.add(promise);
    void promise.then(
      () => pending.delete(promise),
      () => pending.delete(promise),
    );
    return promise;
  };
  const uncertain = async () => {
    if (entered && outcome === 'UNCONFIRMED') {
      try {
        await lifecycle.uncertain();
      } catch {
        /* Retain the original durable ticket. */
      }
    }
  };
  const settle = async (kind: RecoverySettlement['kind']) => {
    // A later ROLLBACK is never proof that a submitted COMMIT did not commit.
    if (kind === 'ROLLBACK_CONFIRMED' && submitted) {
      await uncertain();
      return;
    }
    if (outcome !== 'UNCONFIRMED') return;
    // Native acknowledgement is truth even if the independent journal fails.
    outcome = kind;
    await lifecycle.settleTransaction({
      kind,
      evidenceId:
        kind === 'COMMIT_CONFIRMED' && domainReceipt
          ? domainReceipt.evidenceId
          : receipt + ':' + kind,
    });
  };
  const release = () => {
    if (!physical || released) return;
    released = true;
    // Destroying an unknown connection is hygiene, NOT settlement evidence.
    try {
      physical.release(outcome === 'UNCONFIRMED' || connectionError);
    } finally {
      physical.removeListener('error', onConnectionError);
    }
  };
  const send = async (client: PoolClient, query: Query, values?: unknown[]) => {
    const sql = typeof query === 'string' ? query : query.text;
    const command = sql.trim().replace(/;\s*$/, '').toUpperCase();
    if (command === 'ROLLBACK') {
      const result = await client.query(query, values);
      if (result.command === 'ROLLBACK') await settle('ROLLBACK_CONFIRMED');
      else throw admissionUnavailable();
      return result;
    }
    if (closing) throw admissionUnavailable();
    check();
    if (command === 'COMMIT') {
      const left = remaining();
      await client.query(
        "SELECT set_config('statement_timeout',$1,true),set_config('lock_timeout',$2,true)",
        [
          String(Math.max(1, Math.min(budgets.statementMs, left))),
          String(Math.max(1, Math.min(budgets.lockMs, left))),
        ],
      );
      check();
      lifecycle.beforeCommit();
      submitted = true;
      // NO await between validation/submission marking and native SQL dispatch.
      const acknowledgement = client.query(query, values);
      const result = await acknowledgement;
      if (result.command !== 'COMMIT') throw admissionUnavailable();
      await settle('COMMIT_CONFIRMED');
      return result;
    }
    if (/^(COMMIT|ROLLBACK|BEGIN)\b/.test(command) && command !== 'BEGIN')
      throw admissionUnavailable();
    if (command === 'BEGIN') {
      if (began) throw admissionUnavailable();
      began = true; // Lost BEGIN ACK may still mean an open transaction.
    } else {
      // Every domain statement may wait or be the final write (including CTEs).
      // The actual cancellation writer adds its precise resource-bound hooks too.
      lifecycle.beforeFinalMutation();
      const left = remaining();
      await client.query(
        "SELECT set_config('statement_timeout',$1,true),set_config('lock_timeout',$2,true)",
        [
          String(Math.max(1, Math.min(budgets.statementMs, left))),
          String(Math.max(1, Math.min(budgets.lockMs, left))),
        ],
      );
      check();
    }
    const result = await client.query(query, values);
    check();
    lifecycle.afterRowLock();
    return result;
  };
  const proxiedPool = new Proxy(options.pool, {
    get(target, property) {
      if (property === 'query')
        return () => {
          throw admissionUnavailable();
        };
      if (property === 'connect')
        return () =>
          track(
            (async () => {
              if (physical || closing) throw admissionUnavailable();
              const client = await target.connect();
              if (physical || closing) {
                client.release(true);
                throw admissionUnavailable();
              }
              physical = client;
              client.on('error', onConnectionError);
              check();
              // Direct restricted LOGIN, not owner-session SET ROLE. No credentials read.
              const identity = (
                await client.query<{
                  current: string;
                  session: string;
                  database: string;
                  denied: boolean;
                }>(`
        SELECT current_user AS current,session_user AS session,current_database() AS database,
        (r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolbypassrls OR r.rolreplication
        OR EXISTS(SELECT 1 FROM pg_auth_members WHERE member=r.oid)
        OR EXISTS(SELECT 1 FROM pg_class WHERE relnamespace='public'::regnamespace AND relowner=r.oid)
        OR EXISTS(SELECT 1 FROM pg_database WHERE datname=current_database() AND datdba=r.oid)
        OR has_database_privilege(current_user,current_database(),'CREATE')
        OR has_database_privilege(current_user,current_database(),'TEMP')
        OR has_schema_privilege(current_user,'public','CREATE')) AS denied
        FROM pg_roles r WHERE rolname=current_user`)
              ).rows[0];
              if (
                !identity ||
                identity.denied ||
                identity.current !== expectedRole ||
                identity.session !== expectedRole ||
                identity.database !== expectedDatabase
              )
                throw admissionUnavailable();
              check();
              return new Proxy(client, {
                get(connection, key) {
                  if (key === 'release')
                    return () => {
                      /* Executor releases after all driver work. */
                    };
                  if (key === 'query')
                    return (...args: unknown[]) => {
                      const value = args[0];
                      if (
                        args.length > 2 ||
                        (typeof value !== 'string' &&
                          (!value ||
                            typeof value !== 'object' ||
                            typeof (value as { text?: unknown }).text !==
                              'string')) ||
                        (args[1] !== undefined && !Array.isArray(args[1]))
                      )
                        return Promise.reject(admissionUnavailable());
                      return track(
                        send(
                          connection,
                          value as Query,
                          args[1] as unknown[] | undefined,
                        ),
                      );
                    };
                  const value: unknown = Reflect.get(
                    connection,
                    key,
                    connection,
                  );
                  return typeof value === 'function'
                    ? (value as (...args: unknown[]) => unknown).bind(
                        connection,
                      )
                    : value;
                },
              });
            })(),
          );
      const value: unknown = Reflect.get(target, property, target);
      return typeof value === 'function'
        ? (value as (...args: unknown[]) => unknown).bind(target)
        : value;
    },
  });
  return Object.freeze({
    lifecycle,
    async run<T>(
      run: (tx: Prisma.TransactionClient) => Promise<T>,
      limits: { maxWait: number; timeout: number },
    ): Promise<T> {
      if (used) throw admissionUnavailable();
      used = true;
      let prisma: PrismaClient | undefined;
      let value: T | undefined;
      let failed = false;
      try {
        receiver.assertCurrent();
        entered = true; // An uncertain entry must retain its preallocated identity.
        await lifecycle.enterTransaction();
        effective = new RecoveryDeadline(
          Math.min(budgets.transactionMs, remaining()),
        );
        const nested = effective.transactionLimits(budgets);
        prisma = new PrismaClient({
          adapter: new PrismaPg(proxiedPool, { disposeExternalPool: false }),
        });
        value = await prisma.$transaction(
          async (tx) => {
            const result = await run(tx);
            if (domainReceipt)
              await writeRecoveryReceipt(
                tx,
                domainReceipt,
                lifecycle.context.binding,
              );
            return result;
          },
          {
            maxWait: Math.min(limits.maxWait, nested.maxWait),
            timeout: Math.min(limits.timeout, nested.timeout),
          },
        );
        if (outcome !== 'COMMIT_CONFIRMED') throw admissionUnavailable();
      } catch {
        failed = true;
      }
      // Keep cleanup separate from response/failure selection. No finally block
      // may accidentally replace an acknowledged outcome with a cleanup error.
      closing = true; // A late acquisition must not start new SQL work.
      while (pending.size) await Promise.allSettled([...pending]);
      if (entered && outcome === 'UNCONFIRMED' && !submitted) {
        try {
          if (!began)
            await settle('ROLLBACK_CONFIRMED'); // Proven no BEGIN submitted.
          else if (physical) {
            const acknowledgement = await physical.query('ROLLBACK');
            if (acknowledgement.command === 'ROLLBACK')
              await settle('ROLLBACK_CONFIRMED');
          }
        } catch {
          /* No acknowledgement means no settlement claim. */
        }
      }
      try {
        await prisma?.$disconnect();
      } catch {
        failed = true;
      }
      while (pending.size) await Promise.allSettled([...pending]);
      try {
        release();
      } catch {
        failed = true;
      }
      await uncertain(); // Independent uncertainty I/O follows client cleanup.
      if (failed || connectionError) throw admissionUnavailable();
      // Cleanup can wait beyond the owner's authority/budget. Recheck only
      // after all asynchronous cleanup, without rewriting known settlement.
      check();
      const disclosure: unknown = afterCommit();
      if (disclosure !== undefined) {
        if (typeof (disclosure as { then?: unknown })?.then === 'function')
          void Promise.resolve(disclosure).catch(() => {});
        throw admissionUnavailable();
      }
      check();
      return value as T;
    },
    status: () =>
      Object.freeze({ used, submitted, outcome, pending: pending.size }),
  });
}
