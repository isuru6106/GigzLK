import { test } from "node:test";
import assert from "node:assert/strict";
import { adminReadContracts } from "../../lib/admin-read-contracts.ts";
import { createServiceBff } from "../../../../packages/bff/http.ts";
import {
  project,
  requestSpec,
  WireError,
} from "../../../../packages/bff/service-contracts.ts";
import {
  domainProject,
  domainBrowserProject,
} from "../../../../packages/bff/owner-contracts.ts";
const id = "11111111-1111-4111-8111-111111111111";
test("default BFF keeps Admin business unavailable and auth receivers unmounted", async () => {
  const bff = createServiceBff();
  for (const [method, path, status] of [
    ["GET", "auth/session", 404],
    ["POST", "auth/login", 404],
    ["POST", "auth/logout", 404],
    ["GET", "disputes/" + id, 503],
    ["GET", "contracts/assignments/" + id, 503],
  ]) {
    const response = await bff(
      new Request("https://admin.example.test/api/v1/" + path, { method }),
      path.split("/"),
    );
    assert.equal(response.status, status);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("set-cookie"), null);
  }
});
test("read inventory matches existing operation paths and strips native private dispute fields", () => {
  for (const operation of Object.keys(adminReadContracts)) {
    const spec = requestSpec(operation, { id });
    assert.equal(spec.method, "GET");
    assert.equal(
      adminReadContracts[operation].path.replace(":id", id),
      spec.path
        .replace("/internal/v1/contracts", "/api/v1/contracts")
        .split("?")[0],
    );
  }
  const v = domainProject(
    "disputes.read",
    {
      caseId: id,
      state: "OPEN",
      version: "9007199254740993",
      privateNotes: "private",
      learnerId: id,
    },
    { id },
  );
  assert.deepEqual(v, { id, state: "OPEN", revision: "9007199254740993" });
  assert.throws(() =>
    domainBrowserProject("disputes.read", { ...v, token: "private" }, { id }),
  );
  assert.deepEqual(domainProject("disputes.history", [], { id }), []);
});
test("assignment projection is bounded and a source mismatch cannot disclose another record", () => {
  const raw = {
    assignmentId: id,
    contractId: id,
    state: "CONTRACT_ACCEPTED",
    revision: 2,
    acceptedContractRevision: 1,
    privateNotes: "private",
  };
  const v = project("contracts.assignment", raw, { id });
  assert.ok(!("privateNotes" in v));
  assert.equal(v.revision, 2);
  assert.throws(() =>
    project("contracts.assignment", raw, {
      id: "22222222-2222-4222-8222-222222222222",
    }),
  );
});
test("server BFF rejects Marketplace audience and final disclosure loss in isolated authority fixtures", async () => {
  let dispatches = 0,
    denyDisclosure = false,
    audience = "MARKETPLACE";
  const deps = {
    origin: "https://admin.example.test",
    audience: "ADMIN",
    timeoutMs: 1000,
    assertReady() {},
    authority: {
      async resolve() {
        return { contextId: "synthetic", audience };
      },
      async requireCsrf() {
        throw Error("no mutations");
      },
      async csrfToken() {
        throw Error("not requested");
      },
      async credentials() {
        return { authorization: "synthetic-test-proof" };
      },
      async requireDisclosure() {
        if (denyDisclosure) throw new WireError(503);
      },
      async beginMutation() {
        throw Error("no mutations");
      },
    },
    clients: {
      async call() {
        dispatches++;
        return { id, state: "OPEN", revision: "1" };
      },
    },
  };
  const request = () =>
    new Request("https://admin.example.test/api/v1/disputes/" + id);
  const bff = createServiceBff(deps);
  assert.equal((await bff(request(), ["disputes", id])).status, 403);
  assert.equal(dispatches, 0);
  audience = "ADMIN";
  denyDisclosure = true;
  const denied = await bff(request(), ["disputes", id]);
  assert.equal(denied.status, 503);
  assert.deepEqual(await denied.json(), {
    code: "AUTH_UNAVAILABLE",
    recovery: "PENDING",
  });
  denyDisclosure = false;
  assert.equal((await bff(request(), ["disputes", id])).status, 200);
  // Synthetic server authority evidence only: no runtime/UI accepting host.
});
