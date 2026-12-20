import { createRequire } from "node:module";
import { isAbsolute } from "node:path";
import type { Pool } from "pg";
import {
  createLocalChatGateway,
  type LocalChatResolvers,
} from "./local-bindings";
import {
  createPhase3ChatGateway,
  type ChatSession,
} from "./phase3-composition";

/** Trusted operator module: reuse #355 host.chat, plus current Contract lookup.
 * No cookie decoding, native grants, credentials or assignments are synthesized. */
export interface LocalChatHost {
  chat: Pick<LocalChatResolvers, "resolveCookie" | "current">;
  assignment: LocalChatResolvers["assignment"];
  close?(): Promise<void>;
}
export function localChatStartupEnabled(env: NodeJS.ProcessEnv): boolean {
  return (
    process.env.NODE_ENV !== "production" &&
    ["development", "test"].includes(env.NODE_ENV ?? "") &&
    env.CHAT_ACCEPTING_COMPOSITION === "true" &&
    env.CHAT_RUNTIME_PROFILE === "REVIEWED_NON_PRODUCTION" &&
    env.CHAT_BROWSER_ORIGIN === "https://localhost:18444" &&
    env.CHAT_SOCKET_ORIGINS === "https://localhost:18444" &&
    env.CHAT_SESSION_COOKIE_NAME === "gigzlk-session" &&
    env.CHAT_REDACTION_RELAY_ENABLED === "false" &&
    env.CHAT_LOCAL_BINDINGS === "LOCAL_E2E_V1" &&
    env.PORT === "3015" &&
    /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(
      env.CHAT_LOCAL_EPOCH ?? "",
    ) &&
    !!env.CHAT_AUTHORITY_DATABASE_URL &&
    !!env.CHAT_REDIS_URL &&
    !!env.CHAT_LOCAL_HOST_MODULE &&
    isAbsolute(env.CHAT_LOCAL_HOST_MODULE) &&
    env.CHAT_LOCAL_HOST_MODULE.endsWith(".js")
  );
}
export async function attachLocalChatStartup(
  server: Parameters<typeof createPhase3ChatGateway>[0],
  runtime: Pool,
  env: NodeJS.ProcessEnv,
  ready: () => boolean,
) {
  const denied = () => ({
    ...createPhase3ChatGateway(
      server,
      runtime,
      { ...env, CHAT_ACCEPTING_COMPOSITION: "false" },
      ready,
    ),
    accepting: false,
    closeAuthority: () => Promise.resolve(),
  });
  if (!localChatStartupEnabled(env)) return denied();
  let host: LocalChatHost | undefined;
  try {
    const url = new URL(env.DATABASE_URL ?? "");
    if (
      !["postgres:", "postgresql:"].includes(url.protocol) ||
      !["localhost", "127.0.0.1", "postgres"].includes(url.hostname) ||
      url.pathname !== "/gigzlk_chat" ||
      url.username !== "local_e2e_chat_runtime" ||
      url.search ||
      url.hash
    )
      throw Error("Restricted local Chat runtime URL required");
    const role = await runtime.query<{
      safe: boolean;
    }>(`SELECT current_user='local_e2e_chat_runtime' AND current_user=session_user AND current_database()='gigzlk_chat' AND current_schema()='public'
      AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)
      AND NOT has_schema_privilege(current_user,'public','CREATE')
      AND NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND pg_has_role(current_user,c.relowner,'USAGE'))
      AS safe FROM pg_roles WHERE rolname=current_user`);
    if (!role.rows[0]?.safe)
      throw Error("Restricted local Chat LOGIN required");
    const loaded: unknown = createRequire(__filename)(
      env.CHAT_LOCAL_HOST_MODULE!,
    );
    const factory = (
      loaded as {
        createLocalChatHost?: (
          context: Readonly<{ env: Readonly<NodeJS.ProcessEnv> }>,
        ) => Promise<LocalChatHost>;
      }
    )?.createLocalChatHost;
    if (typeof factory !== "function")
      throw Error("Local Chat host export required");
    host = await factory(Object.freeze({ env: Object.freeze({ ...env }) }));
    if (
      !host?.chat ||
      (host.close !== undefined && typeof host.close !== "function") ||
      ![host.chat.resolveCookie, host.chat.current, host.assignment].every(
        (f) => typeof f === "function",
      )
    )
      throw Error("Independent BFF/Auth/Contract bindings required");
    const resolve = host.chat.resolveCookie.bind(host.chat),
      current = host.chat.current.bind(host.chat),
      assignment = host.assignment.bind(host);
    const custody = (s: ChatSession) => {
      if (
        !s ||
        typeof s.bindingId !== "string" ||
        !/^[A-Za-z0-9_-]{43}$/.test(s.bindingId)
      )
        throw Error("Confirmed BFF custody required");
      return s;
    };
    const resolvers: LocalChatResolvers = {
      async resolveCookie(selector, signal) {
        return custody(await resolve(selector, signal));
      },
      async current(session, signal) {
        custody(session);
        const checked = custody(await current(session, signal));
        if (checked.bindingId !== session.bindingId)
          throw Error("BFF custody changed");
        return checked;
      },
      assignment,
    };
    if (!localChatStartupEnabled(env)) throw Error("Local Chat disabled");
    const attached = createLocalChatGateway(
      server,
      runtime,
      env,
      ready,
      resolvers,
    );
    const owned = host;
    return {
      ...attached,
      accepting: true,
      async closeAuthority() {
        await attached.closeAuthority();
        await owned.close?.();
      },
    };
  } catch {
    if (typeof host?.close === "function") await host.close().catch(() => {});
    // Missing/invalid bindings never become synthetic authority or a partial host.
    return denied();
  }
}
