// Native Auth signature/session/replay + native Marketplace HTTP/SQL. Grant,
// registration/restore controls and the BFF custody selection are disposable host
// fixtures, not deployment approval or full encrypted-custody/browser evidence.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { randomUUID, randomBytes, generateKeyPairSync, sign } from "node:crypto";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Pool } from "pg";
import { createDashboardRecords, type DashboardSession } from "./dashboard-records.ts";
import { createPublisherJobsDashboard } from "./publisher-jobs-authority.ts";
const require = createRequire(import.meta.url);
const { NestFactory } = require("../../../../services/auth/node_modules/@nestjs/core");
const { AppModule } = require("../../../../services/auth/dist/app.module");
const { configureHttp } = require("../../../../services/auth/dist/configure-http");
const { DatabaseService } = require("../../../../services/auth/dist/database.service");
const { MarketplaceSessionService } = require("../../../../services/auth/dist/sessions/marketplace-session.service");
const { AccessSigningKeyService } = require("../../../../services/auth/dist/access-tokens/access-signing-key.service");
const { sessionControlFixture } = require("../../../../services/auth/scripts/session-control-fixture.cjs");
const { MarketplaceHttpModule } = require("../../../../services/marketplace/dist/marketplace-http.module");
const { MarketplaceAccessVerifier } = require("../../../../services/marketplace/dist/marketplace-access");
const { AuthSessionCurrentAuthority } = require("../../../../services/marketplace/dist/auth-session-write-authority");
const { PublisherJobsOwnerSource } = require("../../../../services/marketplace/dist/publisher-jobs-owner-source");
const { applyMigrations } = require("../../../../services/marketplace/dist/migrations");
test("native Auth/Marketplace Publisher Jobs: restricted SQL, ownership and current revocation", async t => {
  const authUrl = new URL(process.env.DATABASE_URL ?? ""), marketUrl = new URL(process.env.MARKETPLACE_TEST_DATABASE_URL ?? "");
  assert.equal(authUrl.hostname, "127.0.0.1"); assert.equal(authUrl.pathname, "/gigzlk_auth_ci"); assert.equal(marketUrl.pathname, "/gigzlk_marketplace_test");
  const directory = await mkdtemp(join(tmpdir(), "publisher-native-")), owner = new Pool({ connectionString: marketUrl.href });
  const names = ["NODE_ENV", "AUTH_PHASE3_ENABLED", "AUTH_ASSERTION_KEYS_FILE", "AUTH_MARKETPLACE_SERVICE_ISSUER", "AUTH_MARKETPLACE_BFF_ISSUER", "AUTH_ADMIN_BFF_ISSUER", "AUTH_LEARNING_SERVICE_ISSUER", "AUTH_OPERATIONS_SERVICE_ISSUER", "AUTH_ACCESS_SIGNING_KID", "AUTH_ACCESS_PRIVATE_KEY_FILE", "AUTH_ACCESS_PUBLIC_KEY_FILE", "AUTH_ACCESS_TOKEN_ISSUER"];
  const previous = new Map(names.map(k => [k, process.env[k]]));
  const account = randomUUID(), foreign = randomUUID(), job = randomUUID(), closed = randomUUID(), foreignJob = randomUUID();
  const schema = "publisher_native_" + randomBytes(6).toString("hex"), role = "publisher_native_" + randomBytes(6).toString("hex");
  const keys = generateKeyPairSync("rsa", { modulusLength: 2048 }), serviceKeys = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const issuer = "urn:fixture:marketplace", audience = "urn:fixture:auth";
  let revoked = false, unavailable = false, withdraw = false, roleCreated = false;
  let db: InstanceType<typeof DatabaseService> | undefined, auth: Awaited<ReturnType<typeof NestFactory.create>> | undefined, market: Awaited<ReturnType<typeof NestFactory.create>> | undefined;
  let runtime: Pool | undefined, scoped: Pool | undefined, release: (() => Promise<unknown>) | undefined;
  try {
    for (const key of names) Reflect.deleteProperty(process.env, key);
    Reflect.set(process.env, "NODE_ENV", "test"); process.env.AUTH_PHASE3_ENABLED = "false";
    const file = async (name: string, value: string) => { const path = join(directory, name); await writeFile(path, value, { flag: "wx", mode: 0o600 }); return path; };
    process.env.AUTH_MARKETPLACE_SERVICE_ISSUER = issuer; process.env.AUTH_ACCESS_TOKEN_ISSUER = audience; process.env.AUTH_ACCESS_SIGNING_KID = "publisher-access";
    process.env.AUTH_ACCESS_PRIVATE_KEY_FILE = await file("private.pem", keys.privateKey.export({ type: "pkcs8", format: "pem" }).toString());
    process.env.AUTH_ACCESS_PUBLIC_KEY_FILE = await file("public.pem", keys.publicKey.export({ type: "spki", format: "pem" }).toString());
    process.env.AUTH_ASSERTION_KEYS_FILE = await file("assertions.json", JSON.stringify([{ issuer, subject: issuer, audience, keys: [{ kid: "publisher-service", pem: serviceKeys.publicKey.export({ type: "spki", format: "pem" }) }] }]));
    db = new DatabaseService(); release = await sessionControlFixture(db);
    await db.client.account.create({ data: { id: account, email: account + "@example.invalid", emailNormalized: account + "@example.invalid", passwordHash: "NOT_A_CREDENTIAL", status: "ACTIVE", emailVerifiedAt: new Date() } });
    const authenticatedAt = new Date(Date.now() - 1000), session = await new MarketplaceSessionService(db).createForAccount(account, authenticatedAt, 1, 1);
    auth = await NestFactory.create(AppModule, { logger: false, abortOnError: false }); configureHttp(auth); await auth.listen(0, "127.0.0.1");
    const access = auth.get(AccessSigningKeyService).sign({ issuer: audience, accountId: account, sessionId: session.sessionId, sessionExpiresAt: session.sessionExpiresAt, authenticatedAt });
    const assertion = async () => { const now = Math.floor(Date.now() / 1000), enc = (v: object) => Buffer.from(JSON.stringify(v)).toString("base64url");
      const data = enc({ alg: "RS256", typ: "gigzlk-service-assertion+jwt", kid: "publisher-service" }) + "." + enc({ iss: issuer, sub: issuer, aud: audience, iat: now, exp: now + 30, jti: randomBytes(16).toString("hex") });
      return data + "." + sign("sha256", Buffer.from(data), serviceKeys.privateKey).toString("base64url"); };
    const verifier = new MarketplaceAccessVerifier(audience, { async get(kid: string) { return kid === "publisher-access" ? keys.publicKey : null; } });
    const currentSession = new AuthSessionCurrentAuthority(await auth.getUrl() + "/internal/v1/auth/session/check", assertion);
    const principal = await verifier.verifyAuthorization(["Bearer " + access.accessToken]);
    await owner.query("CREATE SCHEMA " + schema); const scopedUrl = new URL(marketUrl); scopedUrl.searchParams.set("options", "-c search_path=" + schema);
    await applyMigrations({ connectionString: scopedUrl.href }); scoped = new Pool({ connectionString: scopedUrl.href });
    await scoped.query("UPDATE marketplace_event_control SET enabled=true,retained_record_limit=100 WHERE id=true");
    const password = randomBytes(24).toString("hex"); await owner.query("CREATE ROLE " + role + " LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '" + password + "'"); roleCreated = true;
    await scoped.query("GRANT USAGE ON SCHEMA " + schema + " TO " + role); await scoped.query("GRANT SELECT ON marketplace_job TO " + role);
    const runtimeUrl = new URL(scopedUrl); runtimeUrl.username = role; runtimeUrl.password = password;
    runtime = new Pool({ connectionString: runtimeUrl.href, max: 2, connectionTimeoutMillis: 1000, statement_timeout: 1500 });
    const local = () => { if (revoked || unavailable) throw Error("fixture current authority unavailable"); };
    market = await NestFactory.create(MarketplaceHttpModule.withOptions({ pool: runtime, issuer: audience, keys: { async get() { return keys.publicKey; } },
      writeAuthority: { async requireWrite(p: { accountId: string }, action: string, token: string) { local(); assert.equal(action, "READ_OWN_JOBS"); assert.equal(p.accountId, account); await currentSession.requireCurrent(p, token); local(); } } }), { logger: false, abortOnError: false });
    await market.listen(0, "127.0.0.1");
    const source = new PublisherJobsOwnerSource(runtime, { requireCurrent(e: { accountId: string }) { local(); assert.equal(e.accountId, account); } });
    const selected = { binding: { callerIssuer: issuer, serviceAudience: audience, application: "MARKETPLACE", contextBinding: "fixture-context", operationId: "fixture-operation", bffEpoch: "fixture-epoch", selectionGeneration: 1, operationFence: 1,
      admission: { namespaceId: randomUUID(), epoch: randomUUID(), attemptComponent: randomUUID(), attemptId: randomUUID() } }, authenticatedContextId: "fixture-context", authenticatedEpoch: "fixture-epoch", accessToken: access.accessToken, sessionId: session.sessionId, accessExpiresAt: access.accessExpiresAt.getTime(), sessionExpiresAt: session.sessionExpiresAt.getTime(), operationId: "fixture-operation" } as const;
    const registration = { issuerId: "fixture-owner-policy", version: 1, restoreEpoch: randomUUID() };
    const options = createPublisherJobsDashboard({ profile: "REVIEWED_NON_PRODUCTION", registration, origin: await market.getUrl(), allowDisposableLoopback: true, maxInFlight: 1,
      ports: { assertCurrent: local, requireCurrent: local, async resolve(ticket) { local(); return { registration, ticket, grantId: randomUUID(), grantVersion: 1 }; },
        async owners(e, ids, budget) { await currentSession.requireCurrent(principal, access.accessToken); return source.read({ accountId: e.ticket.accountId, sessionId: e.ticket.sessionId, invocationId: e.ticket.invocationId, jobIds: ids }, budget.signal); },
        async requireDisclosure() { if (withdraw) revoked = true; local(); } } });
    const read = createDashboardRecords(options, async (): Promise<DashboardSession> => { await currentSession.requireCurrent(principal, access.accessToken); return { accountId: account, selected, sessionExpiresAt: session.sessionExpiresAt.getTime() }; }, "https://localhost:18444");
    const request = () => new Request("https://localhost:18444/api/v1/publisher/jobs");
    await t.test("real native Auth and empty persisted owner list return authorized empty", async () => { const res = await read(request()); assert.equal(res.status, 200); assert.deepEqual(await res.json(), { items: [], nextCursor: null }); });
    for (const [id, publisher, state] of [[job, account, "OPEN"], [closed, account, "CLOSED"], [foreignJob, foreign, "OPEN"]]) await scoped.query("INSERT INTO marketplace_job(id,publisher_id,request_id,title,description,budget_minor,original_title,original_description,original_budget_minor,state) VALUES($1,$2,$3,'Fixture','Synthetic',100,'Fixture','Synthetic',100,$4)", [id, publisher, randomUUID(), state]);
    await t.test("OPEN/CLOSED history excludes foreign owners and strips owner fields", async () => { const res = await read(request()); assert.equal(res.status, 200); const body = await res.json(); assert.equal(body.items.length, 2); assert.deepEqual(body.items.map((v: { state: string }) => v.state).sort(), ["CLOSED", "OPEN"]); assert.ok(body.items.every((v: object) => !Object.hasOwn(v, "publisherId"))); });
    await t.test("persisted foreign and missing owner lookups are concealed 404", async () => { for (const id of [foreignJob, randomUUID()]) await assert.rejects(() => source.read({ accountId: account, sessionId: session.sessionId, invocationId: randomUUID(), jobIds: [id] }, new AbortController().signal), (e: { getStatus(): number }) => e.getStatus() === 404); });
    await t.test("final disclosure withdrawal and unavailable current source return sanitized 503", async () => { for (const mode of ["withdraw", "unavailable"]) { withdraw = mode === "withdraw"; unavailable = mode === "unavailable"; const res = await read(request()); assert.equal(res.status, 503); assert.deepEqual(await res.json(), { code: "AUTH_UNAVAILABLE", recovery: "PENDING" }); revoked = false; withdraw = false; unavailable = false; } });
    await t.test("real persisted Auth revocation withholds owner records", async () => { await db!.client.authSession.update({ where: { id: session.sessionId }, data: { revokedAt: new Date() } }); assert.equal((await read(request())).status, 503); });
    for (const sql of ["UPDATE marketplace_job SET title=title", "DELETE FROM marketplace_job", "CREATE TABLE denied(id int)"]) await assert.rejects(() => runtime!.query(sql), (e: { code: string }) => e.code === "42501");
  } finally {
    await market?.close(); await auth?.close(); await runtime?.end(); await scoped?.end(); await owner.query("DROP SCHEMA IF EXISTS " + schema + " CASCADE");
    if (roleCreated) { await owner.query("DROP OWNED BY " + role); await owner.query("DROP ROLE " + role); } await owner.end();
    if (db) { await db.client.serviceAssertionReplay.deleteMany({ where: { issuer } }); await db.client.authSession.deleteMany({ where: { accountId: account } }); await db.client.account.deleteMany({ where: { id: account } }); await release?.(); await db.onModuleDestroy(); }
    for (const key of names) { if (previous.get(key) === undefined) Reflect.deleteProperty(process.env, key); else Reflect.set(process.env, key, previous.get(key)); }
    await rm(directory, { recursive: true, force: true });
  }
});
