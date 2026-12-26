import { test } from "node:test";
import assert from "node:assert/strict";
import {
  adminPanelsLocked,
  adminSessionState,
  adminSessionMessages,
  createAdminSessionController,
} from "../../lib/admin-session.ts";
test("Marketplace session confirmation is role-unverified, never Admin authority", () => {
  assert.equal(adminSessionState("authenticated"), "role-unverified");
  for (const state of Object.keys(adminSessionMessages))
    assert.equal(adminPanelsLocked(state), true);
});
test("Admin hydration preserves denial distinctions and uses only bounded same-origin session reads", async () => {
  for (const [status, code, expected] of [
    [200, "AUTHENTICATED", "role-unverified"],
    [401, "UNAUTHENTICATED", "unauthenticated"],
    [401, "SESSION_UNAVAILABLE", "expired"],
    [403, "FORBIDDEN", "forbidden"],
    [503, "AUTH_UNAVAILABLE", "unavailable"],
    [404, "NOT_FOUND", "unavailable"],
  ]) {
    const c = createAdminSessionController(async (path, options) => {
      assert.equal(path, "/api/v1/auth/session");
      assert.equal(options.credentials, "same-origin");
      assert.equal(options.cache, "no-store");
      assert.equal(options.redirect, "error");
      assert.ok(options.signal);
      return Response.json({ code }, { status });
    });
    await c.refresh();
    assert.equal(c.snapshot(), expected);
    assert.equal(adminPanelsLocked(c.snapshot()), true);
  }
});
test("unreviewed role/MFA claims, extra secrets, unknown codes and malformed responses never unlock", async () => {
  const responses = [
    Response.json({
      code: "AUTHENTICATED",
      roles: ["ADMIN"],
      audience: "ADMIN",
      mfa: true,
    }),
    Response.json({ code: "AUTHENTICATED", token: "private-token" }),
    Response.json({ code: "private-stack@example.test" }),
    new Response("private-stack"),
    new Response("x".repeat(2000), {
      headers: { "content-type": "application/json" },
    }),
  ];
  for (const response of responses) {
    const c = createAdminSessionController(async () => response);
    await c.refresh();
    assert.equal(c.snapshot(), "unavailable");
  }
  assert.ok(
    !Object.values(adminSessionMessages).join().includes("private-token"),
  );
});
test("later denial wins over an ignored-abort late session confirmation", async () => {
  let release;
  let calls = 0;
  const wait = new Promise((r) => {
    release = r;
  });
  const c = createAdminSessionController(async () =>
    ++calls === 1
      ? await wait
      : Response.json({ code: "FORBIDDEN" }, { status: 403 }),
  );
  const first = c.refresh();
  await c.refresh();
  assert.equal(c.snapshot(), "forbidden");
  release(Response.json({ code: "AUTHENTICATED" }));
  await first;
  assert.equal(c.snapshot(), "forbidden");
});
test("invalidation immediately removes earlier state and fences pending work", async () => {
  let release;
  const wait = new Promise((r) => {
    release = r;
  });
  let calls = 0;
  const c = createAdminSessionController(async () =>
    ++calls === 1 ? Response.json({ code: "AUTHENTICATED" }) : await wait,
  );
  await c.refresh();
  assert.equal(c.snapshot(), "role-unverified");
  const work = c.refresh();
  c.invalidate();
  assert.equal(c.snapshot(), "loading");
  release(Response.json({ code: "AUTHENTICATED" }));
  await work;
  assert.equal(c.snapshot(), "loading");
});
test("network failure is a fixed unavailable state, not an empty or successful session", async () => {
  const c = createAdminSessionController(async () => {
    throw Error("private-stack");
  });
  await c.refresh();
  assert.equal(c.snapshot(), "unavailable");
});

test('legitimate Marketplace profile facts never unlock Admin panels',async()=>{
 const c=createAdminSessionController(async()=>Response.json({code:'AUTHENTICATED',profileFacts:{version:'GIGZLK_MARKETPLACE_PROFILE_FACTS_V1',profiles:[{kind:'WORKER',revision:1},{kind:'PUBLISHER',revision:2}]}},{headers:{'Cache-Control':'no-store'}}));await c.refresh();assert.equal(c.snapshot(),'role-unverified');assert.equal(adminPanelsLocked(c.snapshot()),true);
});
