import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createBrowserAccountHandler,
  type BrowserAccountPorts,
} from "./account-http.ts";
const origin = "http://localhost:18081",
  password = "a sufficiently long new password";
const request = (body: unknown) =>
  new Request(origin + "/api/v1/auth/password-reset/confirm", {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
function ports(
  status: "INVALID_RESET_TOKEN" | "IP_RATE_LIMITED" | "throw",
): BrowserAccountPorts {
  return {
    async admit() {
      return {
        assertCurrent() {},
        async requireCsrf() {},
        async begin() {
          return {
            assertCurrent() {},
            async confirmed() {},
            async uncertain() {},
          };
        },
      };
    },
    execute() {
      if (status === "throw") return Promise.reject(Error("lost ACK"));
      return Promise.resolve({ status });
    },
  };
}
test("reset proof-format and definite consumed/expired/superseded failures share INVALID_RESET_TOKEN", async () => {
  const valid = "gpr1." + Buffer.alloc(32, 1).toString("base64url");
  const handler = createBrowserAccountHandler(
    origin,
    ports("INVALID_RESET_TOKEN"),
  );
  for (const token of ["bad", "bad\u0000token", "\ud800", valid]) {
    const r = await handler(
      request({ token, newPassword: password }),
      "CONFIRM_PASSWORD_RESET",
    );
    assert.equal(r.status, 400);
    assert.deepEqual(await r.json(), { code: "INVALID_RESET_TOKEN" });
  }
});
test("uncertain reset confirmation remains pending and trusted IP limit returns429", async () => {
  const r = await createBrowserAccountHandler(origin, ports("throw"))(
    request({
      token: "gpr1." + Buffer.alloc(32, 1).toString("base64url"),
      newPassword: password,
    }),
    "CONFIRM_PASSWORD_RESET",
  );
  assert.equal(r.status, 503);
  assert.deepEqual(await r.json(), {
    code: "PASSWORD_RESET_UNCONFIRMED",
    recovery: "PENDING",
  });
  const limited = await createBrowserAccountHandler(
    origin,
    ports("IP_RATE_LIMITED"),
  )(request({ email: "synthetic@example.test" }), "REQUEST_PASSWORD_RESET");
  assert.equal(limited.status, 429);
  assert.deepEqual(await limited.json(), { code: "RATE_LIMITED" });
});
