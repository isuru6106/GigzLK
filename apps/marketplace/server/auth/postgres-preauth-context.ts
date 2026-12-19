import "server-only";
import { createHash } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import {
  createPreauthBootstrap,
  preauthPolicy,
  type PreauthContext,
  type PreauthContextStore,
} from "./preauth-context.ts";
export class PreauthError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status = 503, code = "AUTH_UNAVAILABLE") {
    super("Pre-auth context unavailable");
    this.status = status;
    this.code = code;
  }
}
export const isOpaqueContextId = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[A-Za-z0-9_-]{43}$/.test(value) &&
  Buffer.from(value, "base64url").length === 32 &&
  Buffer.from(value, "base64url").toString("base64url") === value;
const digest = (v: string) =>
  createHash("sha256").update(v, "ascii").digest("hex");
export type PreauthOptions = Readonly<{
  profile: "REVIEWED_NON_PRODUCTION";
  origin: string;
  restoreEpoch: string;
  assertCurrent(restoreEpoch: string): void;
}>;
type Row = {
  id: string;
  epoch: string;
  restore_epoch: string;
  origin: string;
  application: "MARKETPLACE";
  selector_digest: string;
  created_at: Date;
  expires_at: Date;
  disabled_at: Date | null;
  confirmed_at: Date | null;
};
// The ONLY PostgreSQL store contract; browser factory and database time are shared.
// Independent restore scope is never substituted for a per-context opaque epoch.
export class PostgresPreauthContext implements PreauthContextStore {
  private readonly pool: Pool;
  private readonly options: PreauthOptions;
  private allocationUncertain = false;
  constructor(pool: Pool, options: PreauthOptions) {
    this.pool = pool;
    const u = new URL(options.origin);
    if (
      u.origin !== options.origin ||
      u.protocol !== "https:" ||
      options.profile !== "REVIEWED_NON_PRODUCTION" ||
      !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(
        options.restoreEpoch,
      ) ||
      typeof options.assertCurrent !== "function"
    )
      throw new PreauthError();
    this.options = Object.freeze({
      ...options,
      assertCurrent: options.assertCurrent.bind(options),
    });
    this.assertReady();
  }
  get origin() {
    return this.options.origin;
  }
  assertReady() {
    if (!["test", "development"].includes(process.env.NODE_ENV ?? ""))
      throw new PreauthError();
    const v: unknown = this.options.assertCurrent(this.options.restoreEpoch);
    if (v !== undefined) {
      if (typeof (v as { then?: unknown })?.then === "function")
        void Promise.resolve(v).catch(() => {});
      throw new PreauthError();
    }
  }
  private async clock(c: Pick<PoolClient, "query">) {
    const now = (
      await c.query("SELECT clock_timestamp()::timestamptz(3) AS now")
    ).rows[0]?.now;
    if (!(now instanceof Date) || !Number.isSafeInteger(now.getTime()))
      throw new PreauthError();
    return now.getTime();
  }
  async now() {
    return this.tx((c) => this.clock(c));
  }
  private async tx<T>(
    run: (c: PoolClient, limit: number) => Promise<T>,
    allocation = false,
  ): Promise<T> {
    this.assertReady();
    const c = await this.pool.connect();
    let submitted = false,
      settled = false;
    try {
      await c.query("BEGIN");
      await c.query("SET LOCAL lock_timeout='250ms'");
      await c.query("SET LOCAL statement_timeout='1500ms'");
      const r = (
        await c.query(
          "SELECT restore_epoch,retained_limit,protocol FROM bff_preauth_control WHERE id=1 AND enabled FOR UPDATE",
        )
      ).rows[0];
      this.assertReady();
      if (
        !r ||
        r.restore_epoch !== this.options.restoreEpoch ||
        r.protocol !== "OPAQUE_PREAUTH_V1"
      )
        throw new PreauthError();
      const result = await run(c, r.retained_limit);
      this.assertReady();
      submitted = true;
      const ack = await c.query("COMMIT");
      if (ack.command !== "COMMIT") throw new PreauthError();
      settled = true;
      this.assertReady();
      return result;
    } catch (error) {
      if (allocation && submitted && !settled) this.allocationUncertain = true;
      if (!submitted) {
        try {
          settled = (await c.query("ROLLBACK")).command === "ROLLBACK";
        } catch {}
      }
      if (error instanceof PreauthError) throw error;
      throw new PreauthError();
    } finally {
      c.release(!settled);
    }
  }
  private candidate(context: PreauthContext) {
    if (
      !isOpaqueContextId(context.selector) ||
      !isOpaqueContextId(context.contextId) ||
      !isOpaqueContextId(context.epoch) ||
      context.origin !== this.options.origin ||
      context.application !== "MARKETPLACE" ||
      !Number.isSafeInteger(context.issuedAt) ||
      !Number.isSafeInteger(context.expiresAt) ||
      context.expiresAt - context.issuedAt !== preauthPolicy.contextTtlMs
    )
      throw new PreauthError();
  }
  private checkRow(
    row: Row | undefined,
    now: number,
    context?: PreauthContext,
  ): Row {
    if (
      !row ||
      row.restore_epoch !== this.options.restoreEpoch ||
      row.origin !== this.options.origin ||
      row.application !== "MARKETPLACE" ||
      row.disabled_at ||
      row.created_at.getTime() > now ||
      row.expires_at.getTime() <= now
    )
      throw new PreauthError();
    if (
      context &&
      (row.id !== context.contextId ||
        row.epoch !== context.epoch ||
        row.selector_digest !== digest(context.selector) ||
        row.created_at.getTime() !== context.issuedAt ||
        row.expires_at.getTime() !== context.expiresAt)
    )
      throw new PreauthError();
    return row;
  }
  async resolveOrCreate(
    selector: string | undefined,
    candidate: PreauthContext,
    _now: number,
  ) {
    void _now;
    this.candidate(candidate);
    if (selector !== undefined && !isOpaqueContextId(selector))
      throw new PreauthError();
    if (selector === undefined && this.allocationUncertain)
      throw new PreauthError();
    return this.tx(async (c, limit) => {
      let row: Row;
      if (selector !== undefined) {
        row = this.checkRow(
          (
            await c.query<Row>(
              "SELECT * FROM bff_preauth_context WHERE selector_digest=$1 FOR UPDATE",
              [digest(selector)],
            )
          ).rows[0],
          await this.clock(c),
        );
        if (!row.confirmed_at)
          await c.query(
            "UPDATE bff_preauth_context SET confirmed_at=clock_timestamp()::timestamptz(3) WHERE id=$1",
            [row.id],
          );
      } else {
        // Cross-replica fence: until a first cookie is confirmed, no second first
        // allocation is allowed. Lost SQL/browser acknowledgement retains this row.
        if (
          (
            await c.query(
              "SELECT id FROM bff_preauth_context WHERE confirmed_at IS NULL AND disabled_at IS NULL LIMIT 1",
            )
          ).rowCount
        )
          throw new PreauthError();
        const total = (
          await c.query(
            "SELECT (SELECT count(*) FROM bff_preauth_context)+(SELECT count(*) FROM bff_preauth_csrf) AS n",
          )
        ).rows[0].n;
        if (BigInt(total) >= BigInt(limit)) throw new PreauthError();
        const now = await this.clock(c);
        row = (
          await c.query<Row>(
            "INSERT INTO bff_preauth_context(id,selector_digest,epoch,restore_epoch,origin,application,created_at,expires_at) VALUES($1,$2,$3,$4::uuid,$5,'MARKETPLACE',$6,$7) RETURNING *",
            [
              candidate.contextId,
              digest(candidate.selector),
              candidate.epoch,
              this.options.restoreEpoch,
              this.options.origin,
              new Date(now),
              new Date(now + preauthPolicy.contextTtlMs),
            ],
          )
        ).rows[0];
      }
      const context = Object.freeze({
        selector: selector ?? candidate.selector,
        contextId: row.id,
        epoch: row.epoch,
        origin: row.origin,
        application: row.application,
        issuedAt: row.created_at.getTime(),
        expiresAt: row.expires_at.getTime(),
      });
      return Object.freeze({ context, created: selector === undefined });
    }, selector === undefined);
  }
  async issueCsrf(
    context: PreauthContext,
    token: string,
    _now: number,
    expiresAt: number,
  ) {
    void _now;
    this.candidate(context);
    if (!isOpaqueContextId(token) || !Number.isSafeInteger(expiresAt))
      throw new PreauthError();
    await this.tx(async (c, limit) => {
      const row = (
        await c.query<Row>(
          "SELECT * FROM bff_preauth_context WHERE id=$1 FOR UPDATE",
          [context.contextId],
        )
      ).rows[0];
      const now = await this.clock(c);
      this.checkRow(row, now, context);
      const total = (
        await c.query(
          "SELECT (SELECT count(*) FROM bff_preauth_context)+(SELECT count(*) FROM bff_preauth_csrf) AS n",
        )
      ).rows[0].n;
      if (BigInt(total) >= BigInt(limit)) throw new PreauthError();
      const end = Math.min(
        context.expiresAt,
        now + preauthPolicy.csrfTtlMs,
        expiresAt,
      );
      if (end <= now) throw new PreauthError();
      await c.query(
        "INSERT INTO bff_preauth_csrf(digest,context_id,epoch,created_at,expires_at) VALUES($1,$2,$3,$4,$5)",
        [
          digest(token),
          context.contextId,
          context.epoch,
          new Date(now),
          new Date(end),
        ],
      );
    });
  }
  async requireCsrf(context: PreauthContext, token: string, _now: number) {
    void _now;
    this.candidate(context);
    if (!isOpaqueContextId(token)) throw new PreauthError(403, "CSRF_INVALID");
    await this.tx(async (c) => {
      const row = (
        await c.query<Row>(
          "SELECT * FROM bff_preauth_context WHERE id=$1 FOR UPDATE",
          [context.contextId],
        )
      ).rows[0];
      const csrf = (
        await c.query(
          "SELECT expires_at FROM bff_preauth_csrf WHERE digest=$1 AND context_id=$2 AND epoch=$3 FOR UPDATE",
          [digest(token), context.contextId, context.epoch],
        )
      ).rows[0];
      const now = await this.clock(c);
      this.checkRow(row, now, context);
      if (!row.confirmed_at) throw new PreauthError(403, "CSRF_INVALID");
      if (!csrf || csrf.expires_at.getTime() <= now)
        throw new PreauthError(403, "CSRF_INVALID");
    });
  }
}
export function createPreauthContextHandler(store?: PostgresPreauthContext) {
  return createPreauthBootstrap(
    store
      ? {
          origin: store.origin,
          store,
          now: () => store.now(),
          assertReady: () => store.assertReady(),
        }
      : undefined,
  );
}
