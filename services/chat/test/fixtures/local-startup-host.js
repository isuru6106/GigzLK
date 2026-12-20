// Test-only host module. Production startup has no default path to this fixture.
exports.createLocalChatHost = async ({ env }) => {
  if (!/^[a-f0-9]{16}$/.test(env.CHAT_STARTUP_FIXTURE_NONCE ?? ""))
    throw Error("Owned startup fixture required");
  return (await import("./local-startup-host.mjs")).createFixtureHost(env);
};
