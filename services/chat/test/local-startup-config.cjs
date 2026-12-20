const { test } = require("node:test"),
  assert = require("node:assert/strict");
const { createServer } = require("node:http");
const {
  localChatStartupEnabled,
  attachLocalChatStartup,
} = require("../dist/local-startup");
const env = {
  NODE_ENV: "test",
  PORT: "3015",
  CHAT_ACCEPTING_COMPOSITION: "true",
  CHAT_RUNTIME_PROFILE: "REVIEWED_NON_PRODUCTION",
  CHAT_BROWSER_ORIGIN: "https://localhost:18444",
  CHAT_SOCKET_ORIGINS: "https://localhost:18444",
  CHAT_SESSION_COOKIE_NAME: "gigzlk-session",
  CHAT_REDACTION_RELAY_ENABLED: "false",
  CHAT_LOCAL_BINDINGS: "LOCAL_E2E_V1",
  CHAT_LOCAL_EPOCH: "4ab560bd-1a44-456b-8fad-68ff5870dcf3",
  CHAT_AUTHORITY_DATABASE_URL:
    "postgresql://local_e2e_chat_authority@localhost/gigzlk_chat",
  CHAT_REDIS_URL: "redis://localhost:6379",
  CHAT_LOCAL_HOST_MODULE: require("path").resolve(
    "test/fixtures/local-startup-host.js",
  ),
};
test("local startup requires every explicit local opt-in and never enables production", () => {
  assert.equal(localChatStartupEnabled({}), false);
  assert.equal(localChatStartupEnabled(env), true);
  for (const patch of [
    { NODE_ENV: "production" },
    { CHAT_ACCEPTING_COMPOSITION: "false" },
    { CHAT_RUNTIME_PROFILE: "DISABLED" },
    { CHAT_BROWSER_ORIGIN: "https://foreign.invalid" },
    { CHAT_SOCKET_ORIGINS: "https://foreign.invalid" },
    { CHAT_SESSION_COOKIE_NAME: "gigzlk-preauth" },
    { CHAT_LOCAL_HOST_MODULE: "" },
    { CHAT_REDACTION_RELAY_ENABLED: "true" },
    { CHAT_AUTHORITY_DATABASE_URL: "" },
  ])
    assert.equal(localChatStartupEnabled({ ...env, ...patch }), false);
});
test("absent bindings install denying socket and HTTP recovery authority without database access", async () => {
  const server = createServer();
  const attached = await attachLocalChatStartup(
    server,
    {
      query() {
        throw Error("Unexpected DB access");
      },
    },
    {},
    () => false,
  );
  try {
    assert.equal(attached.accepting, false);
    await assert.rejects(attached.httpAuthority.forRequest({}).verify());
  } finally {
    await attached.gateway.close();
    await attached.closeAuthority();
  }
});
test("invalid or privileged runtime never loads an accepting host", async () => {
  const server = createServer();
  const attached = await attachLocalChatStartup(
    server,
    {
      async query() {
        return { rows: [{ safe: false }] };
      },
    },
    {
      ...env,
      DATABASE_URL: "postgresql://local_e2e_chat_runtime@localhost/gigzlk_chat",
    },
    () => true,
  );
  try {
    assert.equal(attached.accepting, false);
    await assert.rejects(attached.httpAuthority.forRequest({}).verify());
  } finally {
    await attached.gateway.close();
  }
});

test("incomplete, throwing or invalid-cleanup host modules fall back to denying authority", async () => {
  const fs = require("node:fs"),
    path = require("node:path"),
    { randomUUID } = require("node:crypto");
  for (const body of [
    "exports.createLocalChatHost=async()=>({})",
    "exports.createLocalChatHost=async()=>{throw Error('Unavailable')}",
    "exports.createLocalChatHost=async()=>({chat:{resolveCookie(){},current(){}},assignment(){},close:42})",
  ]) {
    const directory = path.resolve("build", "startup-unit-" + randomUUID());
    fs.mkdirSync(directory, { recursive: true });
    const file = path.join(directory, "host.js");
    fs.writeFileSync(file, body);
    const server = createServer(),
      attached = await attachLocalChatStartup(
        server,
        {
          async query() {
            return { rows: [{ safe: true }] };
          },
        },
        {
          ...env,
          DATABASE_URL:
            "postgresql://local_e2e_chat_runtime@localhost/gigzlk_chat",
          CHAT_LOCAL_HOST_MODULE: file,
        },
        () => true,
      );
    try {
      assert.equal(attached.accepting, false);
      await assert.rejects(attached.httpAuthority.forRequest({}).verify());
    } finally {
      await attached.gateway.close();
    }
  }
});
