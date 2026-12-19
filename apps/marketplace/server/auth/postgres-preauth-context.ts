import "server-only";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
export class PreauthError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string) {
    super("Pre-auth context unavailable");
    this.status = status;
    this.code = code;
  }
}
const digest = (value: string) =>
  createHash("sha256").update(value, "ascii").digest("hex");
const canonical = (v: unknown): v is string =>
  typeof v === "string" &&
  /^[A-Za-z0-9_-]{43}$/.test(v) &&
  Buffer.from(v, "base64url").length === 32 &&
  Buffer.from(v, "base64url").toString("base64url") === v;
export type PreauthContext = Readonly<{
  contextId: string;
  epoch: string;
  audience: "MARKETPLACE";
  origin: string;
  expiresAt: number;
  csrfExpiresAt: number;
  checkedAt: number;
}>;
export type BoundPreauthProof = Readonly<{
  version: string;
  caller: string;
  serviceAudience: string;
  applicationAudience: "MARKETPLACE";
  contextId: string;
  epoch: string;
  operationId: string;
  action: string;
  method: "POST";
  path: string;
  payloadCommitment: string;
  deadline: number;
}>;
export interface ReviewedPreauthProofVerifier {
  verify(proof: unknown): Promise<BoundPreauthProof>;
}
export type PreauthOptions = Readonly<{
  profile: "REVIEWED_NON_PRODUCTION";
  origin: string;
  epoch: string;
  assertCurrent(epoch: string): void;
  allowLoopbackHttp?: boolean;
  proofProtocolVersion?: string;
  proofVerifier?: ReviewedPreauthProofVerifier;
}>;
function cookie(request: Request) {
  const raw = request.headers.get("cookie") ?? "";
  const values = raw
    .split(";")
    .map((s) => s.trim())
    .filter((s) => s.startsWith("gigzlk-preauth="))
    .map((s) => s.slice("gigzlk-preauth=".length));
  if (values.length > 1 || (values.length === 1 && !canonical(values[0])))
    throw new PreauthError(401, "PREAUTH_CONTEXT_INVALID");
  return values[0];
}
export class PostgresPreauthContext {
  private readonly options: PreauthOptions;
  private readonly pool: Pool;
  constructor(pool: Pool, options: PreauthOptions) {
    this.pool = pool;
    const u = new URL(options.origin);
    if (
      u.origin !== options.origin ||
      options.profile !== "REVIEWED_NON_PRODUCTION" ||
      !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(options.epoch) ||
      typeof options.assertCurrent !== "function" ||
      (u.protocol !== "https:" &&
        !(
          options.allowLoopbackHttp &&
          u.protocol === "http:" &&
          ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)
        ))
    )
      throw new PreauthError(503, "AUTH_UNAVAILABLE");
    this.options = Object.freeze({
      ...options,
      assertCurrent: options.assertCurrent.bind(options),
      proofVerifier:
        options.proofVerifier &&
        Object.freeze({
          verify: options.proofVerifier.verify.bind(options.proofVerifier),
        }),
    });
    this.current();
  }
  private current() {
    if (!["test", "development"].includes(process.env.NODE_ENV ?? ""))
      throw new PreauthError(503, "AUTH_UNAVAILABLE");
    const value: unknown = this.options.assertCurrent(this.options.epoch);
    if (value !== undefined) {
      if (typeof (value as { then?: unknown })?.then === "function")
        void Promise.resolve(value).catch(() => {});
      throw new PreauthError(503, "AUTH_UNAVAILABLE");
    }
  }
  private origin(request: Request, mutation: boolean) {
    const supplied = request.headers.get("origin"),
      site = request.headers.get("sec-fetch-site");
    if (
      (supplied && supplied !== this.options.origin) ||
      (mutation && supplied !== this.options.origin) ||
      (site && site !== "same-origin") ||
      (!supplied && site !== "same-origin")
    )
      throw new PreauthError(403, "ORIGIN_DENIED");
  }
  private async tx<T>(
    run: (c: PoolClient, limit: number) => Promise<T>,
  ): Promise<T> {
    this.current();
    const c = await this.pool.connect();
    let submitted = false,
      settled = false;
    try {
      await c.query("BEGIN");
      await c.query("SET LOCAL lock_timeout='250ms'");
      await c.query("SET LOCAL statement_timeout='1500ms'");
      const controls = await c.query(
        "SELECT epoch,retained_limit FROM bff_preauth_control WHERE id=1 AND enabled FOR UPDATE",
      );
      this.current();
      if (
        controls.rows.length !== 1 ||
        controls.rows[0].epoch !== this.options.epoch
      )
        throw new PreauthError(503, "AUTH_UNAVAILABLE");
      const result = await run(c, controls.rows[0].retained_limit);
      this.current();
      submitted = true;
      const ack = await c.query("COMMIT");
      if (ack.command !== "COMMIT")
        throw new PreauthError(503, "AUTH_UNAVAILABLE");
      settled = true;
      this.current();
      return result;
    } catch (e) {
      if (!submitted) {
        try {
          const r = await c.query("ROLLBACK");
          settled = r.command === "ROLLBACK";
        } catch {
          /* Unknown remains unavailable. */
        }
      }
      if (e instanceof PreauthError) throw e;
      throw new PreauthError(503, "AUTH_UNAVAILABLE");
    } finally {
      c.release(!settled);
    }
  }
  async bootstrap(request: Request): Promise<Response> {
    if (request.method !== "GET")
      throw new PreauthError(405, "METHOD_NOT_ALLOWED");
    if (new URL(request.url).search || request.body)
      throw new PreauthError(400, "INVALID_REQUEST");
    this.origin(request, false);
    const selector = cookie(request),
      fresh = selector ?? randomBytes(32).toString("base64url"),
      csrf = randomBytes(32).toString("base64url");
    const result = await this.tx(async (c, limit) => {
      const total = await c.query(
        "SELECT (SELECT count(*) FROM bff_preauth_context)+(SELECT count(*) FROM bff_preauth_csrf) AS n",
      );
      if (BigInt(total.rows[0].n) + BigInt(selector ? 1 : 2) > BigInt(limit))
        throw new PreauthError(503, "AUTH_UNAVAILABLE");
      let context;
      if (selector) {
        context = (
          await c.query(
            "SELECT id,epoch,expires_at FROM bff_preauth_context WHERE selector_digest=$1 AND epoch=$2::uuid AND origin=$3 AND audience='MARKETPLACE' AND disabled_at IS NULL AND expires_at>clock_timestamp() FOR UPDATE",
            [digest(selector), this.options.epoch, this.options.origin],
          )
        ).rows[0];
        if (!context) throw new PreauthError(401, "PREAUTH_CONTEXT_INVALID");
      } else
        context = (
          await c.query(
            "WITH stamp AS(SELECT clock_timestamp()::timestamptz(3) t) INSERT INTO bff_preauth_context(id,selector_digest,epoch,origin,audience,created_at,expires_at) SELECT $1::uuid,$2,$3::uuid,$4,'MARKETPLACE',t,t+interval '15 minutes' FROM stamp RETURNING id,epoch,expires_at",
            [
              randomUUID(),
              digest(fresh),
              this.options.epoch,
              this.options.origin,
            ],
          )
        ).rows[0];
      const inserted = await c.query(
        "WITH stamp AS(SELECT clock_timestamp()::timestamptz(3) t) INSERT INTO bff_preauth_csrf(digest,context_id,epoch,created_at,expires_at) SELECT $1,$2::uuid,$3::uuid,t,LEAST($4::timestamptz,t+interval '5 minutes') FROM stamp WHERE t<$4::timestamptz",
        [digest(csrf), context.id, context.epoch, context.expires_at],
      );
      if (inserted.rowCount !== 1)
        throw new PreauthError(401, "PREAUTH_CONTEXT_INVALID");
      return { expiresAt: context.expires_at as Date };
    });
    this.current();
    const headers = new Headers({
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    if (!selector)
      headers.set(
        "Set-Cookie",
        "gigzlk-preauth=" +
          fresh +
          "; Path=/; HttpOnly; SameSite=Lax; Expires=" +
          result.expiresAt.toUTCString() +
          (this.options.origin.startsWith("https:") ? "; Secure" : ""),
      );
    return Response.json({ csrfToken: csrf }, { status: 200, headers });
  }
  async requireCsrf(request: Request): Promise<PreauthContext> {
    if (request.method !== "POST")
      throw new PreauthError(405, "METHOD_NOT_ALLOWED");
    this.origin(request, true);
    const selector = cookie(request),
      csrf = request.headers.get("x-csrf-token");
    if (!selector || !canonical(csrf))
      throw new PreauthError(403, "CSRF_INVALID");
    return this.tx(async (c) => {
      const r = (
        await c.query(
          "SELECT c.id,c.epoch,c.origin,c.expires_at,t.expires_at AS csrf_expires_at,clock_timestamp() AS checked_at FROM bff_preauth_context c JOIN bff_preauth_csrf t ON t.context_id=c.id AND t.epoch=c.epoch WHERE c.selector_digest=$1 AND t.digest=$2 AND c.epoch=$3::uuid AND c.origin=$4 AND c.audience='MARKETPLACE' AND c.disabled_at IS NULL AND c.expires_at>clock_timestamp() AND t.expires_at>clock_timestamp() FOR UPDATE OF c,t",
          [
            digest(selector),
            digest(csrf),
            this.options.epoch,
            this.options.origin,
          ],
        )
      ).rows[0];
      if (!r) throw new PreauthError(403, "CSRF_INVALID");
      // SQL expressions may have been evaluated before a row-lock wait.
      const checkedAt = (
        await c.query("SELECT clock_timestamp() AS now")
      ).rows[0].now.getTime();
      if (
        r.expires_at.getTime() <= checkedAt ||
        r.csrf_expires_at.getTime() <= checkedAt
      )
        throw new PreauthError(403, "CSRF_INVALID");
      return Object.freeze({
        contextId: r.id,
        epoch: r.epoch,
        origin: r.origin,
        audience: "MARKETPLACE" as const,
        expiresAt: r.expires_at.getTime(),
        csrfExpiresAt: r.csrf_expires_at.getTime(),
        checkedAt,
      });
    });
  }
  async requireOperationProof(
    request: Request,
    proof: unknown,
    expected: BoundPreauthProof,
  ): Promise<PreauthContext> {
    if (!this.options.proofVerifier || !this.options.proofProtocolVersion)
      throw new PreauthError(503, "PAYLOAD_PROOF_UNAVAILABLE");
    const frozen = Object.freeze({ ...expected });
    const paths: Record<string, string> = {
      LOGIN: "/api/v1/auth/login",
      REGISTER: "/api/v1/auth/register",
      VERIFY_EMAIL: "/api/v1/auth/verify-email",
      REQUEST_PASSWORD_RESET: "/api/v1/auth/password-reset/request",
      CONFIRM_PASSWORD_RESET: "/api/v1/auth/password-reset/confirm",
    };
    if (
      frozen.version !== this.options.proofProtocolVersion ||
      !frozen.caller ||
      !frozen.serviceAudience ||
      ["marketplace", "MARKETPLACE"].includes(frozen.serviceAudience) ||
      !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(
        frozen.operationId,
      ) ||
      !frozen.payloadCommitment ||
      frozen.payloadCommitment.length > 512 ||
      !Number.isSafeInteger(frozen.deadline) ||
      paths[frozen.action] !== frozen.path
    )
      throw new PreauthError(403, "PAYLOAD_PROOF_INVALID");
    await this.requireCsrf(request);
    const verified = Object.freeze({
      ...(await this.options.proofVerifier.verify(proof)),
    });
    const context = await this.requireCsrf(request);
    const keys = [
      "version",
      "caller",
      "serviceAudience",
      "applicationAudience",
      "contextId",
      "epoch",
      "operationId",
      "action",
      "method",
      "path",
      "payloadCommitment",
      "deadline",
    ];
    if (
      Object.keys(verified).sort().join() !== keys.sort().join() ||
      keys.some(
        (k) =>
          verified[k as keyof BoundPreauthProof] !==
          frozen[k as keyof BoundPreauthProof],
      ) ||
      verified.contextId !== context.contextId ||
      verified.epoch !== context.epoch ||
      verified.applicationAudience !== "MARKETPLACE" ||
      verified.method !== "POST" ||
      verified.deadline <= context.checkedAt ||
      verified.deadline > Math.min(context.expiresAt, context.csrfExpiresAt) ||
      new URL(request.url).pathname !== verified.path
    )
      throw new PreauthError(403, "PAYLOAD_PROOF_INVALID");
    return context;
  }
}
export function createPreauthContextHandler(store?: PostgresPreauthContext) {
  return async (request: Request) => {
    try {
      if (!store) throw new PreauthError(503, "AUTH_UNAVAILABLE");
      return await store.bootstrap(request);
    } catch (e) {
      const err =
        e instanceof PreauthError
          ? e
          : new PreauthError(503, "AUTH_UNAVAILABLE");
      return Response.json(
        { code: err.code },
        { status: err.status, headers: { "Cache-Control": "no-store" } },
      );
    }
  };
}
