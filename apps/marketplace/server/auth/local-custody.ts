import "server-only";
import {
  createHash,
  createCipheriv,
  createDecipheriv,
  randomBytes,
  randomUUID,
} from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { isOpaqueContextId } from "./postgres-preauth-context.ts";
import { phase3Origin, readBffPhase3Config } from "./phase3-config.ts";
import { sameOperation, sameAdmission, sameBinding } from "./orchestrator.ts";
import type {
  Access,
  AdmissionBinding,
  Binding,
  PreAdmissionBinding,
  Selection,
} from "./ports.ts";
import type {
  LocalBrowserContext,
  LocalHostOptions,
  LocalSelected,
} from "./local-host-contract.ts";
import { WireError } from "../../../../packages/bff/service-contracts.ts";
import { isDeepStrictEqual } from "node:util";
import { learningTicketSnapshot } from "./learning-invocation.ts";
import type { LearningReadTicket, LearningReadEvidence } from "../upstreams/learning-read-business.ts";
export const localCookieNames = Object.freeze({
  preauth: "gigzlk-preauth",
  session: "gigzlk-session",
  recovery: "__Host-gigzlk-recovery",
});
export const opaqueSelector = () => randomBytes(32).toString("base64url");
export const selectorDigest = (value: string) =>
  createHash("sha256").update(value, "ascii").digest("hex");
export function readLocalCookie(
  request: Request,
  name: string,
): string | undefined {
  const raw = request.headers.get("cookie") ?? "";
  if (raw.length > 8192) throw Error("Cookie unavailable");
  const rows = raw
    .split(";")
    .map((item) => item.trim())
    .filter((item) => item.split("=")[0] === name);
  if (rows.length === 0) return;
  if (rows.length !== 1) throw Error("Cookie unavailable");
  const value = rows[0].slice(name.length + 1);
  if (!isOpaqueContextId(value)) throw Error("Cookie unavailable");
  return value;
}
type Row = {
  operation_id: string;
  context_id: string;
  context_epoch: string;
  action: string;
  parent_operation_id: string | null;
  restore_epoch: string;
  binding: PreAdmissionBinding;
  admission: Binding["admission"] | AdmissionBinding["admission"] | null;
  state: string;
  commitment: string | null;
  proof_deadline: Date | null;
  auth_context_id: string | null;
  auth_epoch: string | null;
  key_id: string | null;
  ciphertext: Buffer | null;
  expires_at: Date | null;
};
export class LocalBffCustody {
  private readonly key: Buffer;
  private readonly uncertain = new Set<string>();
  // Negative-only local fence: never substitutes for durable custody/native
  // session checks or Member 4's current independent authority.
  private readonly learningFences = new Set<string>();
  readonly pool: Pool;
  private readonly o: Pick<
    LocalHostOptions,
    | "restore"
    | "restoreAudience"
    | "custodyKeyId"
    | "custodyKey"
    | "callerIssuer"
    | "serviceAudience"
    | "settlementMarginMs"
  >;
  constructor(
    pool: Pool,
    o: Pick<
      LocalHostOptions,
      | "restore"
      | "restoreAudience"
      | "custodyKeyId"
      | "custodyKey"
      | "callerIssuer"
      | "serviceAudience"
      | "settlementMarginMs"
    >,
  ) {
    this.pool = pool;
    this.o = Object.freeze({ ...o });
    if (
      !Buffer.isBuffer(o.custodyKey) ||
      o.custodyKey.length !== 32 ||
      !o.custodyKeyId ||
      !Number.isInteger(o.settlementMarginMs) ||
      o.settlementMarginMs < 1 ||
      o.settlementMarginMs > 500
    )
      throw Error("Custody key/budget unavailable");
    this.key = Buffer.from(o.custodyKey);
    this.assertCurrent();
  }
  assertCurrent = () => {
    if (
      process.env.NODE_ENV !== "development" ||
      !readBffPhase3Config().enabled
    )
      throw Error("Local BFF host disabled");
    const check: unknown = this.o.restore.assertRestoreCurrent(
      this.o.restore.epoch,
    );
    if (check !== undefined) {
      if (typeof (check as { then?: unknown })?.then === "function")
        void Promise.resolve(check).catch(() => {});
      throw Error("Protected control unavailable");
    }
    const permit = this.o.restore.read();
    if (
      permit.version !== "GIGZLK_LOCAL_AUTH_CONTROL_V1" ||
      permit.epoch !== this.o.restore.epoch ||
      permit.audience !== this.o.restoreAudience ||
      permit.enabled !== true ||
      !Number.isSafeInteger(permit.issuedAt) ||
      !Number.isSafeInteger(permit.expiresAt) ||
      permit.issuedAt > Date.now() ||
      permit.expiresAt <= Date.now() ||
      permit.expiresAt - permit.issuedAt > 30000
    )
      throw Error("Protected control unavailable");
  };
  async assertReady() {
    await this.tx("startup", async () => undefined);
  }
  private permit(now: number) {
    this.assertCurrent();
    const p = this.o.restore.read();
    const remaining = p.expiresAt - now - this.o.settlementMarginMs;
    if (p.issuedAt > now || remaining < 1)
      throw Error("Permit settlement margin unavailable");
    return Math.min(1500, remaining);
  }
  private async clock(c: PoolClient) {
    const now = (
      await c.query("SELECT clock_timestamp()::timestamptz(3) AS now")
    ).rows[0]?.now;
    if (!(now instanceof Date)) throw Error("Clock unavailable");
    return now.getTime();
  }
  private async tx<T>(
    scope: string,
    work: (client: PoolClient) => Promise<T>,
  ): Promise<T> {
    this.assertCurrent();
    if (this.uncertain.has(scope)) throw Error("Original custody pending");
    const acquiring = this.pool.connect();
    let timer: ReturnType<typeof setTimeout> | undefined, client: PoolClient;
    try {
      client = await Promise.race([
        acquiring,
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(Error("Pool unavailable")),
            Math.min(2000, this.permit(Date.now())),
          );
        }),
      ]);
    } catch (error) {
      void acquiring.then(
        (late) => late.release(true),
        () => {},
      );
      throw error;
    } finally {
      if (timer) clearTimeout(timer);
    }
    let submitted = false,
      settled = false;
    try {
      await client.query("BEGIN");
      const budget = this.permit(await this.clock(client));
      await client.query(`SET LOCAL statement_timeout='${budget}ms'`);
      await client.query(`SET LOCAL transaction_timeout='${budget}ms'`);
      await client.query("SET LOCAL lock_timeout='250ms'");
      await client.query("SET LOCAL search_path=pg_catalog,bff_phase3");
      const control = (
        await client.query(
          "SELECT restore_epoch FROM bff_local_control WHERE id=1 AND enabled FOR UPDATE",
        )
      ).rows[0];
      if (!control || control.restore_epoch !== this.o.restore.epoch)
        throw Error("Custody control unavailable");
      const preauth = (
        await client.query(
          "SELECT restore_epoch FROM bff_preauth_control WHERE id=1 AND enabled FOR UPDATE",
        )
      ).rows[0];
      if (!preauth || preauth.restore_epoch !== this.o.restore.epoch)
        throw Error("Preauth control unavailable");
      this.permit(await this.clock(client));
      const result = await work(client);
      this.permit(await this.clock(client));
      submitted = true;
      if ((await client.query("COMMIT")).command !== "COMMIT")
        throw Error("Commit unconfirmed");
      settled = true;
      this.assertCurrent();
      return result;
    } catch (error) {
      if (submitted) this.uncertain.add(scope);
      else
        try {
          settled = (await client.query("ROLLBACK")).command === "ROLLBACK";
        } catch {
          this.uncertain.add(scope);
        }
      throw error;
    } finally {
      client.release(!settled);
    }
  }
  private async context(c: PoolClient, context: LocalBrowserContext) {
    if (context.parentOperationId) {
      const row = await this.row(c, context.parentOperationId);
      if (
        row.state !== "ACTIVE" ||
        row.auth_context_id !== context.contextId ||
        row.auth_epoch !== context.epoch ||
        !row.expires_at ||
        row.expires_at.getTime() <= (await this.clock(c))
      )
        throw Error("Authenticated context unavailable");
      const receipt = (
        await c.query(
          "SELECT confirmed_at,expires_at FROM bff_local_receipt WHERE operation_id=$1 AND disabled_at IS NULL FOR UPDATE",
          [context.parentOperationId],
        )
      ).rows[0];
      if (
        !receipt?.confirmed_at ||
        receipt.expires_at.getTime() <= (await this.clock(c)) ||
        row.expires_at.getTime() <= (await this.clock(c))
      )
        throw Error("Cookie receipt unavailable");
    } else {
      const row = (
        await c.query(
          "SELECT p.* FROM bff_preauth_context p WHERE id=$1 AND epoch=$2 AND restore_epoch=$3::uuid AND origin=$4 AND application='MARKETPLACE' AND confirmed_at IS NOT NULL AND disabled_at IS NULL FOR UPDATE",
          [
            context.contextId,
            context.epoch,
            this.o.restore.epoch,
            phase3Origin,
          ],
        )
      ).rows[0];
      if (!row || row.expires_at.getTime() <= (await this.clock(c)))
        throw Error("Preauth context unavailable");
    }
    this.permit(await this.clock(c));
  }
  private async row(c: PoolClient, id: string): Promise<Row> {
    const row = (
      await c.query<Row>(
        "SELECT * FROM bff_local_operation WHERE operation_id=$1::uuid FOR UPDATE",
        [id],
      )
    ).rows[0];
    if (!row || row.restore_epoch !== this.o.restore.epoch)
      throw Error("Original operation unavailable");
    this.permit(await this.clock(c));
    return row;
  }
  private async originalContext(c: PoolClient, row: Row) {
    await this.context(c, {
      contextId: row.context_id,
      epoch: row.context_epoch,
      parentOperationId: row.parent_operation_id ?? undefined,
    });
    if (
      !row.proof_deadline ||
      row.proof_deadline.getTime() <= (await this.clock(c))
    )
      throw Error("Original payload deadline unavailable");
  }
  private binding(row: Row): Binding {
    if (!row.admission || !("attemptId" in row.admission))
      throw Error("Original association unavailable");
    return Object.freeze({
      ...row.binding,
      admission: Object.freeze({ ...row.admission }),
    });
  }
  private aad(binding: Binding, context: string) {
    return Buffer.from(
      JSON.stringify([
        this.o.restore.epoch,
        this.o.custodyKeyId,
        context,
        binding.callerIssuer,
        binding.serviceAudience,
        binding.contextBinding,
        binding.bffEpoch,
        binding.operationId,
        binding.selectionGeneration,
        binding.operationFence,
        binding.admission.namespaceId,
        binding.admission.epoch,
        binding.admission.attemptComponent,
        binding.admission.attemptId,
      ]),
    );
  }
  private seal(value: LocalSelected) {
    const nonce = randomBytes(12),
      cipher = createCipheriv("aes-256-gcm", this.key, nonce);
    cipher.setAAD(this.aad(value.binding, value.authenticatedContextId));
    const encrypted = Buffer.concat([
      cipher.update(JSON.stringify(value), "utf8"),
      cipher.final(),
    ]);
    return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]);
  }
  private open(row: Row): LocalSelected {
    if (
      row.state !== "ACTIVE" ||
      row.key_id !== this.o.custodyKeyId ||
      !row.ciphertext ||
      row.ciphertext.length < 29 ||
      !row.auth_context_id ||
      !row.auth_epoch
    )
      throw Error("Encrypted custody unavailable");
    const binding = this.binding(row),
      decipher = createDecipheriv(
        "aes-256-gcm",
        this.key,
        row.ciphertext.subarray(0, 12),
      );
    decipher.setAuthTag(row.ciphertext.subarray(12, 28));
    decipher.setAAD(this.aad(binding, row.auth_context_id));
    const value = JSON.parse(
      Buffer.concat([
        decipher.update(row.ciphertext.subarray(28)),
        decipher.final(),
      ]).toString("utf8"),
    ) as LocalSelected;
    if (
      !sameBinding(value.binding, binding) ||
      value.authenticatedContextId !== row.auth_context_id ||
      value.authenticatedEpoch !== row.auth_epoch ||
      !value.accessToken ||
      !value.sessionId ||
      !Number.isSafeInteger(value.accessExpiresAt) ||
      !Number.isSafeInteger(value.sessionExpiresAt) ||
      !row.expires_at ||
      Math.min(value.accessExpiresAt, value.sessionExpiresAt) !==
        row.expires_at.getTime()
    )
      throw Error("Ciphertext binding unavailable");
    return Object.freeze({ ...value, binding });
  }
  deadline() {
    this.assertCurrent();
    return Math.min(
      Date.now() + 30000,
      this.o.restore.read().expiresAt - this.o.settlementMarginMs,
    );
  }
  async preauth(
    selector: string,
    allowUnconfirmed = false,
  ): Promise<LocalBrowserContext> {
    return this.tx("preauth:" + selectorDigest(selector), async (c) => {
      const row = (
        await c.query(
          "SELECT * FROM bff_preauth_context WHERE selector_digest=$1 FOR UPDATE",
          [selectorDigest(selector)],
        )
      ).rows[0];
      if (
        !row ||
        row.origin !== phase3Origin ||
        row.application !== "MARKETPLACE" ||
        row.restore_epoch !== this.o.restore.epoch ||
        (!allowUnconfirmed && !row.confirmed_at) ||
        row.disabled_at ||
        row.expires_at.getTime() <= (await this.clock(c))
      )
        throw Error("Confirmed preauth cookie unavailable");
      return Object.freeze({ contextId: row.id, epoch: row.epoch });
    });
  }
  async pending(contextId: string) {
    return this.tx(
      contextId,
      async (c) =>
        (
          await c.query(
            "SELECT 1 FROM bff_local_operation WHERE context_id=$1 AND state<>'CONFIRMED' LIMIT 1",
            [contextId],
          )
        ).rowCount !== 0,
    );
  }
  async active(binding: Binding) {
    return this.tx(binding.operationId, async (c) => {
      const row = await this.row(c, binding.operationId);
      if (
        !sameBinding(this.binding(row), binding) ||
        !row.expires_at ||
        row.expires_at.getTime() <= (await this.clock(c))
      )
        throw Error("Custody unavailable");
      return this.open(row);
    });
  }
  async authenticated(contextId: string) {
    return this.tx(contextId, async (c) => {
      const rows = (
        await c.query(
          "SELECT operation_id FROM bff_local_operation WHERE auth_context_id=$1",
          [contextId],
        )
      ).rows;
      if (rows.length !== 1) throw Error("Custody unavailable");
      const row = await this.row(c, rows[0].operation_id);
      await this.context(c, {
        contextId,
        epoch: row.auth_epoch!,
        parentOperationId: row.operation_id,
      });
      return this.open(row);
    });
  }
  async quarantine(context: LocalBrowserContext) {
    return this.tx(context.contextId, async (c) => {
      await this.context(c, context);
      return (
        (
          await c.query(
            "SELECT 1 FROM bff_local_operation WHERE context_id=$1 AND state NOT IN('CONFIRMED') LIMIT 1",
            [context.contextId],
          )
        ).rowCount !== 0
      );
    });
  }
  newBinding(context: LocalBrowserContext): PreAdmissionBinding {
    return Object.freeze({
      callerIssuer: this.o.callerIssuer,
      serviceAudience: this.o.serviceAudience,
      application: "MARKETPLACE",
      contextBinding: context.contextId,
      bffEpoch: context.epoch,
      operationId: randomUUID(),
      selectionGeneration: 0,
      operationFence: 1,
    });
  }
  async reserve(
    context: LocalBrowserContext,
    action: string,
    binding: PreAdmissionBinding,
  ) {
    return this.tx(context.contextId, async (c) => {
      await this.context(c, context);
      if (
        binding.contextBinding !== context.contextId ||
        binding.bffEpoch !== context.epoch ||
        binding.callerIssuer !== this.o.callerIssuer ||
        binding.serviceAudience !== this.o.serviceAudience
      )
        throw Error("Original binding unavailable");
      const pending = (
        await c.query(
          "SELECT operation_id FROM bff_local_operation WHERE context_id=$1 AND (action=$2 OR state<>'CONFIRMED') LIMIT 1",
          [context.contextId, action],
        )
      ).rowCount;
      if (pending) throw Error("Original operation retained");
      const limit = (
        await c.query("SELECT max_records FROM bff_local_control WHERE id=1")
      ).rows[0].max_records;
      const total = (
        await c.query(
          "SELECT (SELECT count(*) FROM bff_local_operation)+(SELECT count(*) FROM bff_local_receipt)+(SELECT count(*) FROM bff_local_csrf) AS n",
        )
      ).rows[0].n;
      if (BigInt(total) >= BigInt(limit))
        throw Error("Retained capacity unavailable");
      await c.query(
        "INSERT INTO bff_local_operation(operation_id,context_id,context_epoch,action,parent_operation_id,restore_epoch,binding) VALUES($1::uuid,$2,$3,$4,$5::uuid,$6::uuid,$7::jsonb)",
        [
          binding.operationId,
          context.contextId,
          context.epoch,
          action,
          context.parentOperationId ?? null,
          this.o.restore.epoch,
          JSON.stringify(binding),
        ],
      );
      return (
        (await this.clock(c)) +
        Math.min(
          30000,
          this.o.restore.read().expiresAt -
            (await this.clock(c)) -
            this.o.settlementMarginMs,
        )
      );
    });
  }
  async commitment(id: string, digest: string, deadline: number) {
    await this.tx(id, async (c) => {
      const row = await this.row(c, id);
      if (
        row.state !== "RESERVED" ||
        row.commitment ||
        !/^[0-9a-f]{64}$/.test(digest) ||
        deadline <= (await this.clock(c))
      )
        throw Error("Payload scope unavailable");
      await c.query(
        "UPDATE bff_local_operation SET commitment=$2,proof_deadline=$3 WHERE operation_id=$1::uuid",
        [id, digest, new Date(deadline)],
      );
    });
  }
  async prepare(binding: AdmissionBinding) {
    await this.tx(binding.contextBinding, async (c) => {
      const row = await this.row(c, binding.operationId);
      await this.originalContext(c, row);
      if (row.state !== "RESERVED" || !sameOperation(row.binding, binding))
        throw Error("Admission unavailable");
      await c.query(
        "UPDATE bff_local_operation SET admission=$2::jsonb,state='PREPARED' WHERE operation_id=$1::uuid",
        [binding.operationId, JSON.stringify(binding.admission)],
      );
    });
  }
  async associate(binding: Binding) {
    await this.tx(binding.contextBinding, async (c) => {
      const row = await this.row(c, binding.operationId);
      await this.originalContext(c, row);
      if (
        row.state !== "PREPARED" ||
        !row.admission ||
        !sameAdmission({ ...row.binding, admission: row.admission }, binding)
      )
        throw Error("Association unavailable");
      await c.query(
        "UPDATE bff_local_operation SET admission=$2::jsonb,state='ASSOCIATED' WHERE operation_id=$1::uuid",
        [binding.operationId, JSON.stringify(binding.admission)],
      );
    });
  }
  async activate(binding: Binding, access: Access) {
    await this.tx(binding.contextBinding, async (c) => {
      const row = await this.row(c, binding.operationId);
      await this.originalContext(c, row);
      if (
        row.state !== "ASSOCIATED" ||
        !sameBinding(this.binding(row), binding) ||
        !sameBinding(access.binding, binding) ||
        access.audience !== "marketplace"
      )
        throw Error("Activation unavailable");
      const end = Math.min(access.accessExpiresAt, access.sessionExpiresAt);
      if (
        typeof access.accessToken !== "string" ||
        access.accessToken.length < 1 ||
        access.accessToken.length > 16384 ||
        typeof access.sessionId !== "string" ||
        !access.sessionId ||
        !Number.isSafeInteger(access.accessExpiresAt) ||
        !Number.isSafeInteger(access.sessionExpiresAt) ||
        access.accessExpiresAt > access.sessionExpiresAt ||
        end <= (await this.clock(c))
      )
        throw Error("Expired access");
      const selected: LocalSelected = {
        ...access,
        authenticatedContextId: opaqueSelector(),
        authenticatedEpoch: opaqueSelector(),
        operationId: binding.operationId,
      };
      const encrypted = this.seal(selected);
      await c.query(
        "UPDATE bff_local_operation SET state='ACTIVE',auth_context_id=$2,auth_epoch=$3,key_id=$4,ciphertext=$5,expires_at=$6 WHERE operation_id=$1::uuid",
        [
          binding.operationId,
          selected.authenticatedContextId,
          selected.authenticatedEpoch,
          this.o.custodyKeyId,
          encrypted,
          new Date(end),
        ],
      );
    });
  }
  async receipt(binding: Binding) {
    return this.tx(binding.contextBinding, async (c) => {
      const row = await this.row(c, binding.operationId);
      await this.originalContext(c, row);
      if (!sameBinding(this.binding(row), binding))
        throw Error("Receipt scope unavailable");
      this.open(row);
      const now = await this.clock(c);
      if (!row.expires_at || row.expires_at.getTime() <= now)
        throw Error("Expired receipt");
      const cap = (
          await c.query("SELECT max_records FROM bff_local_control WHERE id=1")
        ).rows[0].max_records,
        total = (
          await c.query(
            "SELECT (SELECT count(*) FROM bff_local_operation)+(SELECT count(*) FROM bff_local_receipt)+(SELECT count(*) FROM bff_local_csrf) AS n",
          )
        ).rows[0].n;
      if (BigInt(total) >= BigInt(cap))
        throw Error("Receipt capacity unavailable");
      const sessionSelector = opaqueSelector(),
        recoverySelector = opaqueSelector();
      await c.query(
        "INSERT INTO bff_local_receipt(operation_id,session_digest,recovery_digest,expires_at) VALUES($1::uuid,$2,$3,$4)",
        [
          binding.operationId,
          selectorDigest(sessionSelector),
          selectorDigest(recoverySelector),
          row.expires_at,
        ],
      );
      return Object.freeze({
        sessionSelector,
        recoverySelector,
        expiresAt: row.expires_at.getTime(),
      });
    });
  }
  async selected(selector: string, confirmed = true): Promise<LocalSelected> {
    if (!isOpaqueContextId(selector)) throw Error("Cookie unavailable");
    return this.tx("session:" + selectorDigest(selector), async (c) => {
      const receipt = (
        await c.query(
          "SELECT operation_id,confirmed_at,expires_at,disabled_at FROM bff_local_receipt WHERE session_digest=$1 FOR UPDATE",
          [selectorDigest(selector)],
        )
      ).rows[0];
      if (
        !receipt ||
        receipt.disabled_at ||
        receipt.expires_at.getTime() <= (await this.clock(c)) ||
        (confirmed && !receipt.confirmed_at)
      )
        throw Error("Session receipt unavailable");
      const row = await this.row(c, receipt.operation_id);
      if (!row.expires_at || row.expires_at.getTime() <= (await this.clock(c)))
        throw Error("Expired custody");
      return this.open(row);
    });
  }
  async confirm(selector: string, recovery: string) {
    await this.tx("session:" + selectorDigest(selector), async (c) => {
      const receipt = (
        await c.query(
          "SELECT * FROM bff_local_receipt WHERE session_digest=$1 AND recovery_digest=$2 FOR UPDATE",
          [selectorDigest(selector), selectorDigest(recovery)],
        )
      ).rows[0];
      if (
        !receipt ||
        receipt.disabled_at ||
        receipt.expires_at.getTime() <= (await this.clock(c))
      )
        throw Error("Receipt unavailable");
      const row = await this.row(c, receipt.operation_id);
      if (!row.expires_at || row.expires_at.getTime() <= (await this.clock(c)))
        throw Error("Expired receipt after row wait");
      this.open(row);
      if (!receipt.confirmed_at)
        await c.query(
          "UPDATE bff_local_receipt SET confirmed_at=clock_timestamp()::timestamptz(3) WHERE operation_id=$1::uuid",
          [row.operation_id],
        );
    });
  }
  async csrf(context: LocalBrowserContext) {
    return this.tx(context.contextId, async (c) => {
      await this.context(c, context);
      if (!context.parentOperationId) throw Error("Authenticated CSRF only");
      const row = await this.row(c, context.parentOperationId),
        now = await this.clock(c),
        token = opaqueSelector();
      const limit = (
        await c.query("SELECT max_records FROM bff_local_control WHERE id=1")
      ).rows[0].max_records;
      const total = (
        await c.query(
          "SELECT (SELECT count(*) FROM bff_local_operation)+(SELECT count(*) FROM bff_local_receipt)+(SELECT count(*) FROM bff_local_csrf) AS n",
        )
      ).rows[0].n;
      if (BigInt(total) >= BigInt(limit))
        throw Error("CSRF capacity unavailable");
      await c.query(
        "INSERT INTO bff_local_csrf(digest,operation_id,context_id,context_epoch,expires_at) VALUES($1,$2::uuid,$3,$4,$5)",
        [
          selectorDigest(token),
          context.parentOperationId,
          context.contextId,
          context.epoch,
          new Date(Math.min(now + 300000, row.expires_at!.getTime())),
        ],
      );
      return token;
    });
  }
  async requireCsrf(context: LocalBrowserContext, token: string) {
    if (!isOpaqueContextId(token)) throw new WireError(403);
    await this.tx(context.contextId, async (c) => {
      await this.context(c, context);
      const row = context.parentOperationId
        ? (
            await c.query(
              "SELECT expires_at FROM bff_local_csrf WHERE digest=$1 AND operation_id=$2::uuid AND context_id=$3 AND context_epoch=$4 FOR UPDATE",
              [
                selectorDigest(token),
                context.parentOperationId,
                context.contextId,
                context.epoch,
              ],
            )
          ).rows[0]
        : (
            await c.query(
              "SELECT expires_at FROM bff_preauth_csrf WHERE digest=$1 AND context_id=$2 AND epoch=$3 FOR UPDATE",
              [selectorDigest(token), context.contextId, context.epoch],
            )
          ).rows[0];
      if (!row || row.expires_at.getTime() <= (await this.clock(c)))
        throw new WireError(403);
    });
  }
  async finish(id: string) {
    await this.tx(id, async (c) => {
      const row = await this.row(c, id);
      await this.originalContext(c, row);
      if (row.state !== "RESERVED") throw Error("Account intent unavailable");
      await c.query(
        "UPDATE bff_local_operation SET state='CONFIRMED' WHERE operation_id=$1::uuid",
        [id],
      );
    });
  }
  async markUncertain(id: string) {
    try {
      await this.tx(id, async (c) => {
        const row = await this.row(c, id);
        if (["RESERVED", "PREPARED", "ASSOCIATED"].includes(row.state))
          await c.query(
            "UPDATE bff_local_operation SET state='UNCERTAIN' WHERE operation_id=$1::uuid",
            [id],
          );
      });
    } catch {
      this.uncertain.add(id);
    }
  }
  async disable(binding: Binding) {
    this.learningFences.add(binding.operationId);
    await this.tx(binding.contextBinding, async (c) => {
      const row = await this.row(c, binding.operationId);
      if (!sameBinding(this.binding(row), binding))
        throw Error("Disable scope unavailable");
      if (row.state === "ACTIVE") {
        await c.query(
          "UPDATE bff_local_operation SET state='DISABLED',ciphertext=NULL WHERE operation_id=$1::uuid",
          [binding.operationId],
        );
        await c.query(
          "UPDATE bff_local_receipt SET disabled_at=clock_timestamp()::timestamptz(3) WHERE operation_id=$1::uuid AND disabled_at IS NULL",
          [binding.operationId],
        );
      } else if (row.state !== "DISABLED") throw Error("Disable pending");
    });
  }
  fenceLearningSession(value: LocalSelected) {
    this.learningFences.add(value.binding.operationId);
  }
  assertLearningCurrent(ticket: LearningReadTicket) {
    this.checkLearning(ticket);
  }
  private checkLearning(ticket:LearningReadTicket, reconciliation=false) {
    this.assertCurrent();
    if (this.learningFences.has(ticket.binding.operationId) ||
        this.uncertain.has(ticket.binding.contextBinding) ||
        (!reconciliation && this.uncertain.has("learning:"+ticket.invocationId)) ||
        ticket.expiresAt<=Date.now()) throw Error("Learning custody fenced");
  }
  private async learningCustody(c:PoolClient, ticket:LearningReadTicket, reconciliation=false) {
    this.checkLearning(ticket,reconciliation);
    const row=await this.row(c,ticket.binding.operationId);
    await this.context(c,{contextId:ticket.authenticatedContextId,epoch:ticket.authenticatedEpoch,parentOperationId:ticket.binding.operationId});
    const selected=this.open(row);
    if(!sameBinding(selected.binding,ticket.binding) || selected.authenticatedContextId!==ticket.authenticatedContextId || selected.authenticatedEpoch!==ticket.authenticatedEpoch || selected.sessionId!==ticket.sessionId || selected.accessExpiresAt<ticket.expiresAt || selected.sessionExpiresAt<ticket.expiresAt || ticket.issuedAt>await this.clock(c) || ticket.expiresAt<=await this.clock(c))
      throw Error("Learning custody association unavailable");
    this.checkLearning(ticket,reconciliation);
    return selected;
  }
  async learningSelected(original:LearningReadTicket):Promise<LocalSelected> {
    const ticket=learningTicketSnapshot(original);
    return this.tx("learning:"+ticket.invocationId,c=>this.learningCustody(c,ticket));
  }
  async reserveLearningInvocation(original:LearningReadTicket) {
    const ticket=learningTicketSnapshot(original);
    await this.tx("learning:"+ticket.invocationId,async c=>{
      await this.learningCustody(c,ticket);
      const capacity=(await c.query("SELECT max_records>(SELECT count(*) FROM bff_learning_invocation) AS available FROM bff_local_control WHERE id=1")).rows[0];
      if(capacity?.available!==true) throw Error("Learning receipt capacity unavailable");
      // No automatic retry, even for an identical duplicate. Resolve the retained
      // original receipt; never repeat an issuer after an uncertain acknowledgement.
      const inserted=await c.query("INSERT INTO bff_learning_invocation(invocation_id,operation_id,ticket) VALUES($1,$2::uuid,$3::jsonb) ON CONFLICT DO NOTHING",[ticket.invocationId,ticket.binding.operationId,JSON.stringify(ticket)]);
      if(inserted.rowCount!==1) throw Error("Original Learning invocation retained");
      this.assertLearningCurrent(ticket);
    });
  }
  async associateLearningInvocation(evidence:LearningReadEvidence) {
    const ticket=learningTicketSnapshot(evidence.ticket), id=evidence.delegationId, version=evidence.delegationVersion;
    await this.tx("learning:"+ticket.invocationId,async c=>{
      await this.learningCustody(c,ticket);
      const row=(await c.query("SELECT ticket,delegation_id,delegation_version FROM bff_learning_invocation WHERE invocation_id=$1 FOR UPDATE",[ticket.invocationId])).rows[0];
      if(!row || !isDeepStrictEqual(row.ticket,ticket) || row.delegation_id!==null || !/^[\x21-\x7e]{1,255}$/.test(id) || !Number.isSafeInteger(version) || version<1 || version>2147483647)
        throw Error("Original Learning receipt unavailable");
      this.assertLearningCurrent(ticket);
      await c.query("UPDATE bff_learning_invocation SET delegation_id=$2,delegation_version=$3 WHERE invocation_id=$1",[ticket.invocationId,id,version]);
    });
  }
  // Read-only reconciliation: no credentials, retry authorization or replay
  // consumption. Caller must separately check current resource/disclosure grants.
  async learningInvocation(original:LearningReadTicket):Promise<LearningReadEvidence|undefined> {
    const ticket=learningTicketSnapshot(original);
    return this.tx("learning-reconcile:"+ticket.invocationId,async c=>{
      await this.learningCustody(c,ticket,true);
      const row=(await c.query("SELECT ticket,delegation_id,delegation_version FROM bff_learning_invocation WHERE invocation_id=$1 FOR UPDATE",[ticket.invocationId])).rows[0];
      if(!row || !isDeepStrictEqual(row.ticket,ticket)) throw Error("Original Learning receipt unavailable");
      this.checkLearning(ticket,true);
      if(row.delegation_id===null) return undefined;
      return Object.freeze({ticket,delegationId:row.delegation_id as string,delegationVersion:row.delegation_version as number});
    });
  }
  asSelection(value: LocalSelected): Selection {
    return { ...value, audience: "marketplace", binding: value.binding };
  }
}
