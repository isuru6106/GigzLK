import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createBrowserAccountHandler,
  accountInput,
  type BrowserAccountPorts,
} from "./account-http.ts";
import { WireError } from "../../../../packages/bff/service-contracts.ts";
const origin = "http://localhost:3000";
const request = (body: unknown, headers: Record<string, string> = {}) =>
  new Request(origin + "/api/v1/auth/register", {
    method: "POST",
    headers: { origin, "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
const valid = {
  email: "test@example.invalid",
  password: "a valid password long enough",
};
function fixture() {
  let executed = 0,
    confirmed = 0,
    pending = 0;
  let denyCsrf = false,
    uncertain = false;
  const ports: BrowserAccountPorts = {
    async admit() {
      return {
        assertCurrent() {},
        async requireCsrf() {
          if (denyCsrf) throw new WireError(403);
        },
        async begin() {
          return {
            assertCurrent() {},
            async confirmed() {
              confirmed++;
            },
            async uncertain() {
              pending++;
            },
          };
        },
      };
    },
    async execute(action) {
      executed++;
      if (uncertain) throw Error("DO NOT LEAK");
      return {
        status: (
          {
            REGISTER: "REGISTERED",
            VERIFY_EMAIL: "VERIFIED",
            REQUEST_PASSWORD_RESET: "RESET_REQUEST_ACCEPTED",
            CONFIRM_PASSWORD_RESET: "PASSWORD_RESET",
          } as const
        )[action],
      };
    },
  };
  return {
    ports,
    counts: () => ({ executed, confirmed, pending }),
    denyCsrf() {
      denyCsrf = true;
    },
    uncertain() {
      uncertain = true;
    },
  };
}
test("account browser mappings return only safe codes after durable confirmation", async () => {
  const f = fixture();
  const handler = createBrowserAccountHandler(origin, f.ports);
  for (const [action, body, code, status] of [
    ["REGISTER", valid, "REGISTERED", 201],
    ["VERIFY_EMAIL", { token: "a".repeat(64) }, "VERIFIED", 200],
    [
      "REQUEST_PASSWORD_RESET",
      { email: valid.email },
      "RESET_REQUEST_ACCEPTED",
      202,
    ],
    [
      "CONFIRM_PASSWORD_RESET",
      {
        token: "gpr1." + Buffer.alloc(32, 1).toString("base64url"),
        newPassword: valid.password,
      },
      "PASSWORD_RESET_COMPLETE",
      200,
    ],
  ] as const) {
    const r = await handler(request(body), action);
    assert.equal(r.status, status);
    assert.deepEqual(await r.json(), { code });
    assert.equal(r.headers.get("set-cookie"), null);
  }
  assert.deepEqual(f.counts(), { executed: 4, confirmed: 4, pending: 0 });
});
test("account routes deny absent authority/origin/CSRF before reading credentials or dispatch", async () => {
  assert.equal(
    (await createBrowserAccountHandler(origin)(request(valid), "REGISTER"))
      .status,
    503,
  );
  const f = fixture();
  const handler = createBrowserAccountHandler(origin, f.ports);
  assert.equal(
    (
      await handler(
        request(valid, { origin: "https://evil.invalid" }),
        "REGISTER",
      )
    ).status,
    403,
  );
  f.denyCsrf();
  assert.equal((await handler(request(valid), "REGISTER")).status, 403);
  assert.equal(f.counts().executed, 0);
});
test("account payloads reject unknown actor fields and malformed canonical proofs", async () => {
  for (const value of [
    { ...valid, accountId: "claimed" },
    { email: valid.email, password: "short" },
  ])
    assert.throws(() => accountInput("REGISTER", value));
  assert.throws(() => accountInput("VERIFY_EMAIL", { token: "A".repeat(64) }));
  assert.throws(() =>
    accountInput("CONFIRM_PASSWORD_RESET", {
      token: "bad",
      newPassword: valid.password,
    }),
  );
  const f = fixture();
  const handler = createBrowserAccountHandler(origin, f.ports);
  const r = await handler(
    new Request(origin + "/api/v1/auth/register", {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: '{"email":"a@b.invalid","email":"c@d.invalid","password":"long enough password"}',
    }),
    "REGISTER",
  );
  assert.equal(r.status, 400);
  assert.equal(f.counts().executed, 0);
});
test("uncertain native account result retains durable intent and never returns credentials or retries", async () => {
  const f = fixture();
  f.uncertain();
  const r = await createBrowserAccountHandler(origin, f.ports)(
    request(valid),
    "REGISTER",
  );
  assert.equal(r.status, 503);
  assert.deepEqual(await r.json(), { code: "AUTH_UNAVAILABLE" });
  assert.deepEqual(f.counts(), { executed: 1, confirmed: 0, pending: 1 });
});
test('late durable intent after browser deadline is retained without dispatch',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 let entered!:()=>void,release!:(intent:import('./account-http.ts').AccountIntent)=>void,settled!:()=>void;
 const started=new Promise<void>(r=>{entered=r;}),late=new Promise<import('./account-http.ts').AccountIntent>(r=>{release=r;}),retained=new Promise<void>(r=>{settled=r;});
 let calls=0;
 const ports:BrowserAccountPorts={async admit(){return {assertCurrent(){},async requireCsrf(){},begin(){entered();return late;}};},async execute(){calls++;return {status:'REGISTERED'};}};
 const pending=createBrowserAccountHandler(origin,ports)(request(valid),'REGISTER');
 await started;t.mock.timers.tick(5000);const response=await pending;
 assert.equal(response.status,503);assert.equal(calls,0);
 release({assertCurrent(){},async confirmed(){assert.fail('late work cannot confirm');},async uncertain(){settled();}});
 await retained;assert.equal(calls,0);
});
