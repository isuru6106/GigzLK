import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import {
  createPhase3ChatGateway,
  type ChatSession,
  type ChatSessionPorts,
} from "./phase3-composition";

export interface LocalChatResolvers {
  // Member1/2 server-owned encrypted cookie custody AND authoritative Auth checks.
  resolveCookie(selector: string, signal: AbortSignal): Promise<ChatSession>;
  current(session: ChatSession, signal: AbortSignal): Promise<ChatSession>;
  assignment(
    id: string,
    signal: AbortSignal,
  ): Promise<
    Readonly<{
      assignmentId: string;
      workerId: string;
      publisherId: string;
      revision: number;
      acceptedContractRevision: number;
      state: string;
    }>
  >;
}
type SessionGrant = {
  account_id: string;
  service_id: string;
  session_id: string;
  revision: number;
  expires_at: Date;
  revoked_at: Date | null;
};
const identity = (a: ChatSession, b: ChatSession) => {
  if (
    !b ||
    a.accountId !== b.accountId ||
    a.serviceId !== b.serviceId ||
    a.sessionId !== b.sessionId ||
    !Number.isSafeInteger(b.expiresAt) ||
    b.expiresAt <= Date.now()
  )
    throw Error("Chat session unavailable");
};
export function createLocalChatSessionPorts(
  env: NodeJS.ProcessEnv,
  database: Pool,
  resolvers?: LocalChatResolvers,
): ChatSessionPorts | undefined {
  if (
    env.CHAT_LOCAL_BINDINGS === undefined ||
    env.CHAT_LOCAL_BINDINGS === "false"
  )
    return undefined;
  const epoch = env.CHAT_LOCAL_EPOCH;
  const gate = () => {
    if (
      process.env.NODE_ENV === "production" ||
      !["test", "development"].includes(env.NODE_ENV ?? "") ||
      env.CHAT_LOCAL_BINDINGS !== "LOCAL_E2E_V1" ||
      env.CHAT_ACCEPTING_COMPOSITION !== "true" ||
      env.CHAT_RUNTIME_PROFILE !== "REVIEWED_NON_PRODUCTION" ||
      env.PORT !== "3015" ||
      env.CHAT_BROWSER_ORIGIN !== "https://localhost:18444" ||
      env.CHAT_SOCKET_ORIGINS !== "https://localhost:18444" ||
      env.CHAT_SESSION_COOKIE_NAME !== "gigzlk-session" ||
      env.CHAT_REDACTION_RELAY_ENABLED !== "false" ||
      !epoch ||
      !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(epoch)
    )
      throw Error("Local Chat binding unavailable");
  };
  gate();
  if (
    !resolvers ||
    !["resolveCookie", "current", "assignment"].every(
      (k) => typeof resolvers[k as keyof LocalChatResolvers] === "function",
    )
  )
    throw Error("Independent BFF/Auth/Contract resolvers required");
  const resolve = resolvers.resolveCookie.bind(resolvers),
    live = resolvers.current.bind(resolvers),
    assignment = resolvers.assignment.bind(resolvers);
  const evidence = new Map<
    string,
    { session: ChatSession; upstream: ChatSession; revision: number }
  >();
  async function sessionGrant(session: ChatSession, signal: AbortSignal) {
    gate();
    signal.throwIfAborted();
    const role = await database.query<{
      safe: boolean;
    }>(`SELECT current_user='local_e2e_chat_authority' AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)
      AND NOT has_schema_privilege(current_user,current_schema(),'CREATE')
      AND NOT has_any_column_privilege(current_user,'chat_local_control','INSERT,UPDATE') AND NOT has_table_privilege(current_user,'chat_local_control','DELETE,TRUNCATE')
      AND NOT has_any_column_privilege(current_user,'chat_local_session_grant','INSERT,UPDATE') AND NOT has_table_privilege(current_user,'chat_local_session_grant','DELETE,TRUNCATE')
      AND NOT has_any_column_privilege(current_user,'chat_local_assignment_grant','INSERT,UPDATE') AND NOT has_table_privilege(current_user,'chat_local_assignment_grant','DELETE,TRUNCATE') AS safe FROM pg_roles WHERE rolname=current_user`);
    if (!role.rows[0]?.safe)
      throw Error("Restricted Chat authorizer role required");
    const result = await database.query<
      SessionGrant & { now: Date; epoch: string; enabled: boolean }
    >(
      `SELECT g.*,clock_timestamp() AS now,c.epoch::text,c.enabled FROM chat_local_session_grant g CROSS JOIN chat_local_control c WHERE c.id=1 AND g.session_id=$1::uuid AND g.account_id=$2::uuid AND g.service_id=$3`,
      [session.sessionId, session.accountId, session.serviceId],
    );
    const row = result.rows[0];
    gate();
    signal.throwIfAborted();
    if (
      !row?.enabled ||
      row.epoch !== epoch ||
      row.revoked_at ||
      row.expires_at <= row.now
    )
      throw Error("Chat session grant unavailable");
    return row;
  }
  async function current(session: ChatSession, signal: AbortSignal) {
    const pinned = evidence.get(session.bindingId ?? "");
    if (
      !pinned ||
      pinned.session.accountId !== session.accountId ||
      pinned.session.serviceId !== session.serviceId ||
      pinned.session.sessionId !== session.sessionId ||
      pinned.session.expiresAt !== session.expiresAt
    )
      throw Error("Chat binding unavailable");
    const checked = await live(pinned.upstream, signal);
    identity(session, checked);
    if (checked.bindingId !== pinned.upstream.bindingId)
      throw Error("Chat custody binding changed");
    const grant = await sessionGrant(session, signal);
    if (
      grant.revision !== pinned.revision ||
      grant.now.getTime() >= session.expiresAt
    )
      throw Error("Chat grant changed");
    return Object.freeze({
      ...pinned.session,
      expiresAt: Math.min(
        pinned.session.expiresAt,
        checked.expiresAt,
        grant.expires_at.getTime(),
      ),
    });
  }
  async function conversation(
    session: ChatSession,
    id: string,
    action: "OPEN" | "HISTORY" | "SEND",
    signal: AbortSignal,
    entryCheck = true,
  ) {
    gate();
    signal.throwIfAborted();
    // Entry is identity validation only on the compound path. No permission is
    // retained; fresh session and action authority are collected after waits.
    const pin = evidence.get(session.bindingId ?? "");
    if (
      !pin ||
      pin.session.accountId !== session.accountId ||
      pin.session.serviceId !== session.serviceId ||
      pin.session.sessionId !== session.sessionId ||
      pin.session.expiresAt !== session.expiresAt
    )
      throw Error("Chat binding unavailable");
    if (entryCheck) await current(session, signal);
    const facts = Object.freeze({ ...(await assignment(id, signal)) });
    if (
      facts.assignmentId !== id ||
      facts.state !== "CONTRACT_ACCEPTED" ||
      facts.workerId === facts.publisherId ||
      ![facts.workerId, facts.publisherId].includes(session.accountId) ||
      !Number.isSafeInteger(facts.revision) ||
      facts.revision < 1 ||
      !Number.isSafeInteger(facts.acceptedContractRevision) ||
      facts.acceptedContractRevision < 1
    )
      throw Error("Chat assignment unavailable");
    const requireGrant = async () => {
      const result = await database.query<{
        worker_id: string;
        publisher_id: string;
        contract_revision: number;
        revision: number;
      }>(
        `SELECT worker_id,publisher_id,contract_revision,revision FROM chat_local_assignment_grant WHERE assignment_id=$1 AND account_id=$2::uuid AND action=$3 AND revoked_at IS NULL AND expires_at>clock_timestamp()`,
        [id, session.accountId, action],
      );
      const grant = result.rows[0];
      if (
        !grant ||
        grant.worker_id !== facts.workerId ||
        grant.publisher_id !== facts.publisherId ||
        grant.contract_revision !== facts.acceptedContractRevision
      )
        throw Error("Chat action grant unavailable");
      return grant;
    };
    const admittedGrant = await requireGrant();
    const after = await assignment(id, signal);
    if (
      after.assignmentId !== facts.assignmentId ||
      after.workerId !== facts.workerId ||
      after.publisherId !== facts.publisherId ||
      after.revision !== facts.revision ||
      after.acceptedContractRevision !== facts.acceptedContractRevision ||
      after.state !== facts.state
    )
      throw Error("Chat assignment changed");
    const latestSession = await current(session, signal);
    // No resolver/session awaits may separate this final action check from return.
    const latestGrant = await requireGrant();
    gate();
    signal.throwIfAborted();
    if (latestSession.expiresAt <= Date.now())
      throw Error("Chat session expired");
    if (latestGrant.revision !== admittedGrant.revision)
      throw Error("Chat action grant changed");
    return {
      assignmentId: id,
      workerId: facts.workerId,
      publisherId: facts.publisherId,
    };
  }
  return Object.freeze({
    async admitCookie(selector: string, signal: AbortSignal) {
      gate();
      signal.throwIfAborted();
      const resolved = await resolve(selector, signal),
        snapshot = Object.freeze({
          accountId: resolved?.accountId,
          serviceId: resolved?.serviceId,
          sessionId: resolved?.sessionId,
          expiresAt: resolved?.expiresAt,
          ...(resolved?.bindingId !== undefined
            ? { bindingId: resolved.bindingId }
            : {}),
        });
      identity(snapshot, snapshot);
      const checked = await live(snapshot, signal);
      identity(snapshot, checked);
      if (checked.bindingId !== snapshot.bindingId)
        throw Error("Chat custody binding changed");
      const grant = await sessionGrant(snapshot, signal);
      for (const [key, value] of evidence)
        if (value.session.expiresAt <= Date.now()) evidence.delete(key);
      if (evidence.size >= 1024)
        throw Error("Chat binding capacity unavailable");
      const session = Object.freeze({
        ...snapshot,
        expiresAt: Math.min(
          snapshot.expiresAt,
          checked.expiresAt,
          grant.expires_at.getTime(),
        ),
        bindingId: randomUUID(),
      });
      evidence.set(session.bindingId, {
        session,
        upstream: snapshot,
        revision: grant.revision,
      });
      return session;
    },
    current,
    conversation,
    authorizeAction(
      session: ChatSession,
      id: string,
      action: "OPEN" | "HISTORY" | "SEND",
      signal: AbortSignal,
    ) {
      return conversation(session, id, action, signal, false);
    },
  });
}

export function createLocalChatGateway(
  server: Parameters<typeof createPhase3ChatGateway>[0],
  runtime: Pool,
  env: NodeJS.ProcessEnv,
  ready: () => boolean,
  resolvers?: LocalChatResolvers,
) {
  if (
    env.CHAT_LOCAL_BINDINGS === undefined ||
    env.CHAT_LOCAL_BINDINGS === "false"
  )
    return {
      ...createPhase3ChatGateway(server, runtime, env, ready),
      closeAuthority: () => Promise.resolve(),
    };
  if (!env.CHAT_AUTHORITY_DATABASE_URL)
    throw Error("Local Chat authority database required");
  let url: URL;
  try {
    url = new URL(env.CHAT_AUTHORITY_DATABASE_URL);
  } catch {
    throw Error("Restricted local Chat authority URL required");
  }
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !["127.0.0.1", "localhost", "postgres"].includes(url.hostname) ||
    url.pathname !== "/gigzlk_chat" ||
    url.username !== "local_e2e_chat_authority" ||
    url.search ||
    url.hash
  )
    throw Error("Restricted local Chat authority URL required");
  const database = new Pool({
    connectionString: url.href,
    max: 4,
    connectionTimeoutMillis: 1500,
    query_timeout: 1500,
    statement_timeout: 1500,
    options: "-c search_path=public",
  });
  const ports = createLocalChatSessionPorts(env, database, resolvers);
  return {
    ...createPhase3ChatGateway(server, runtime, env, ready, ports),
    closeAuthority: () => database.end(),
  };
}
