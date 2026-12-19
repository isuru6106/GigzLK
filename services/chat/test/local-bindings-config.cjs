const { test } = require("node:test"),
  assert = require("node:assert/strict");
const {
  createLocalChatSessionPorts,
  createLocalChatGateway,
} = require("../dist/local-bindings");
const env = {
  NODE_ENV: "test",
  CHAT_LOCAL_BINDINGS: "LOCAL_E2E_V1",
  CHAT_LOCAL_EPOCH: "4ab560bd-1a44-456b-8fad-68ff5870dcf3",
  CHAT_ACCEPTING_COMPOSITION: "true",
  CHAT_RUNTIME_PROFILE: "REVIEWED_NON_PRODUCTION",
  PORT: "3015",
  CHAT_BROWSER_ORIGIN: "https://localhost:18444",
  CHAT_SOCKET_ORIGINS: "https://localhost:18444",
  CHAT_SESSION_COOKIE_NAME: "gigzlk-session",
  CHAT_REDACTION_RELAY_ENABLED: "false",
};
const database = {
  query() {
    throw Error("Unexpected database access");
  },
};
test("local Chat binding is absent by default and requires independent resolvers", () => {
  assert.equal(createLocalChatSessionPorts({}, database), undefined);
  assert.throws(
    () => createLocalChatSessionPorts(env, database),
    /Independent BFF\/Auth\/Contract/,
  );
});
test("local Chat binding rejects production, foreign origins, wrong port and relay enablement", () => {
  for (const patch of [
    { NODE_ENV: "production" },
    { CHAT_RUNTIME_PROFILE: "DISABLED" },
    { CHAT_BROWSER_ORIGIN: "https://foreign.test" },
    { PORT: "3012" },
    { CHAT_REDACTION_RELAY_ENABLED: "true" },
    { CHAT_LOCAL_EPOCH: "" },
  ])
    assert.throws(
      () => createLocalChatSessionPorts({ ...env, ...patch }, database),
      /Local Chat binding unavailable/,
    );
});
test("local Chat factory requires a separate URL and conceals malformed URL contents", () => {
  assert.throws(
    () => createLocalChatGateway(null, database, env, () => true),
    /authority database required/,
  );
  assert.throws(
    () =>
      createLocalChatGateway(
        null,
        database,
        { ...env, CHAT_AUTHORITY_DATABASE_URL: "private-invalid-value" },
        () => true,
      ),
    /^Error: Restricted local Chat authority URL required$/,
  );
  assert.throws(
    () =>
      createLocalChatGateway(
        null,
        database,
        {
          ...env,
          CHAT_AUTHORITY_DATABASE_URL:
            "postgresql://runtime@localhost/gigzlk_chat",
        },
        () => true,
      ),
    /Restricted local Chat authority URL required/,
  );
});
