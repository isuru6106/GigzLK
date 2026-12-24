import { test } from "node:test";
import assert from "node:assert/strict";
import {
  sessionResult,
  readSession,
  dashboardGate,
  sessionMessages,
  accountFailureMessage,
} from "../../lib/session-ui.ts";
import {
  createPhase3Browser,
  phase3BrowserFence,
} from "../../lib/phase3-browser.ts";
test("fixed session states reject unknown codes, extra data and status mismatches", () => {
  for (const [status, code, expected] of [
    [200, "AUTHENTICATED", "authenticated"],
    [401, "SESSION_UNAVAILABLE", "expired"],
    [401, "UNAUTHENTICATED", "unauthenticated"],
    [403, "FORBIDDEN", "forbidden"],
    [503, "AUTH_UNAVAILABLE", "unavailable"],
    [200, "SESSION_UNAVAILABLE", "unavailable"],
  ])
    assert.equal(sessionResult(status, { code }), expected);
  for (const value of [
    null,
    [],
    { code: "AUTHENTICATED", token: "secret" },
    { code: "private-stack@example.test" },
  ])
    assert.equal(sessionResult(200, value), "unavailable");
  assert.ok(!Object.values(sessionMessages).join().includes("private-stack"));
});
test("neither authenticated state nor worker/publisher URL grants dashboard role", () => {
  for (const role of ["worker", "publisher"])
    for (const state of Object.keys(sessionMessages))
      assert.equal(
        dashboardGate(state, role),
        state === "authenticated" ? "role-unverified" : "hidden",
      );
});
test("session hydration uses same-origin no-store endpoint; invalid/unavailable data fails closed", async () => {
  assert.equal(
    await readSession(async (path, init) => {
      assert.equal(path, "/api/v1/auth/session");
      assert.equal(init.credentials, "same-origin");
      assert.equal(init.cache, "no-store");
      assert.equal(init.redirect, "error");
      return Response.json({ code: "AUTHENTICATED" });
    }),
    "authenticated",
  );
  for (const response of [
    Response.json({ code: "AUTH_UNAVAILABLE" }, { status: 503 }),
    new Response("private-stack"),
    Response.json({ code: "AUTHENTICATED", email: "private@example.test" }),
    new Response("x".repeat(2048), {
      headers: { "content-type": "application/json" },
    }),
  ])
    assert.equal(await readSession(async () => response), "unavailable");
  assert.equal(
    await readSession(async () => {
      throw Error("private");
    }),
    "unavailable",
  );
});
function fixture(fetcher) {
  const map = new Map();
  const storage = {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, v),
    removeItem: (k) => map.delete(k),
  };
  let owner = 0;
  return {
    map,
    client: createPhase3Browser({
      storage,
      fetcher,
      owner: () => String(++owner),
      lock: async (run) => run(),
    }),
  };
}
test("logout sends CSRF with no body and accepts only exact complete confirmation", async () => {
  const paths = [];
  const { client, map } = fixture(async (path, init) => {
    paths.push(path);
    if (path.endsWith("client-context"))
      return Response.json({ csrfToken: "a".repeat(43) });
    assert.equal(init.method, "POST");
    assert.equal(init.body, undefined);
    assert.equal(init.headers["x-csrf-token"], "a".repeat(43));
    return Response.json({ code: "LOGOUT_COMPLETE" });
  });
  assert.deepEqual(await client.logout(), {
    kind: "success",
    code: "LOGOUT_COMPLETE",
  });
  assert.equal(map.has(phase3BrowserFence), false);
  assert.equal(paths.length, 2);
});
test("uncertain logout retains cross-tab fence and never retries mutation", async () => {
  let posts = 0;
  const { client, map } = fixture(async (path) => {
    if (path.endsWith("client-context"))
      return Response.json({ csrfToken: "a".repeat(43) });
    posts++;
    return Response.json({ code: "LOGOUT_UNCONFIRMED" }, { status: 503 });
  });
  assert.deepEqual(await client.logout(), { kind: "pending" });
  assert.match(map.get(phase3BrowserFence), /UNCERTAIN/);
  await client.logout();
  assert.equal(posts, 1);
});
test("fixed sign-in denial is displayed without releasing original-operation ownership", async () => {
  const { client, map } = fixture(async (path) =>
    path.endsWith("client-context")
      ? Response.json({ csrfToken: "a".repeat(43) })
      : Response.json({ code: "INVALID_CREDENTIALS" }, { status: 401 }),
  );
  await client.prepare();
  assert.deepEqual(
    await client.submit("LOGIN", {
      email: "fixture@example.test",
      password: "synthetic",
    }),
    { kind: "pending", code: "INVALID_CREDENTIALS" },
  );
  assert.match(map.get(phase3BrowserFence), /UNCERTAIN/);
  assert.match(
    accountFailureMessage("INVALID_CREDENTIALS"),
    /Sign-in was denied/,
  );
  assert.match(accountFailureMessage("FORBIDDEN"), /Access denied/);
  assert.ok(!accountFailureMessage("private-token").includes("private-token"));
});
