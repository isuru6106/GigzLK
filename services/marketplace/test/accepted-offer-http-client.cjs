const assert = require("node:assert/strict");
const { test } = require("node:test");
const { randomUUID } = require("node:crypto");
const {
  AcceptedOfferHttpClient,
} = require("../dist/accepted-offer-http-client");
const deferred = () => {
  let resolve;
  const promise = new Promise((r) => (resolve = r));
  return { promise, resolve };
};
for (const change of ["revoked", "superseded", "expired", "unchanged"]) {
  test(
    "deferred signing rechecks original authority before dispatch: " + change,
    async () => {
      const started = deferred(),
        signed = deferred();
      const original = Object.freeze({
        principal: "marketplace",
        registrationVersion: 1,
        audience: "contract",
        action: "ACCEPTED_OFFER_HANDOFF",
      });
      let version = 1,
        revoked = false,
        expired = false,
        calls = 0;
      const operation = Object.freeze({
        requestKey: randomUUID(),
        offerId: randomUUID(),
        offerRevision: 2,
        contractRevision: 1,
      });
      const prior = global.fetch;
      global.fetch = async (_url, init) => {
        calls++;
        assert.equal(init.method, "POST");
        assert.equal(init.headers["Idempotency-Key"], operation.requestKey);
        return new Response(
          JSON.stringify({
            status: "RECORDED",
            ...operation,
            contractId: randomUUID(),
            assignmentId: randomUUID(),
          }),
          { status: 200 },
        );
      };
      try {
        const client = new AcceptedOfferHttpClient(
          "REVIEWED_NON_PRODUCTION",
          "https://contract.test",
          async () => {
            started.resolve();
            await signed.promise;
            return "a.b.c";
          },
          () => {
            if (revoked || expired || version !== original.registrationVersion)
              throw Error("Original authority no longer current");
          },
        );
        const resultPromise = client.submit(operation);
        await started.promise;
        if (change === "revoked") revoked = true;
        if (change === "superseded") version = 2;
        if (change === "expired") expired = true;
        signed.resolve();
        const result = await resultPromise;
        assert.equal(calls, change === "unchanged" ? 1 : 0);
        assert.equal(
          result.status,
          change === "unchanged" ? "RECORDED" : "RECOVERY_PENDING",
        );
        assert.deepEqual(result.operation, operation);
      } finally {
        global.fetch = prior;
        signed.resolve();
      }
    },
  );
}
