// Requires the current Auth build. Explicit joint test, not the BFF-only unit glob.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import {
  createBrowserAccountHandler,
  type BrowserAccountPorts,
} from "./account-http.ts";
const require = createRequire(import.meta.url);
const native =
  require("../../../../services/auth/dist/credentials/browser-account-adapter.js") as {
    createNativeBrowserAccounts(ports: unknown): {
      requestReset(
        input: { email: string },
        signal: AbortSignal,
      ): Promise<{ status: "RESET_REQUEST_ACCEPTED" }>;
    };
    processBrowserResetRequest(
      input: unknown,
      ports: unknown,
      signal: AbortSignal,
    ): Promise<void>;
  };
const operationId = "11111111-1111-4111-8111-111111111111",
  origin = "https://reset.example.test";
function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
async function flush() {
  for (let i = 0; i < 80; i++) await Promise.resolve();
}
for (const kind of ["known", "absent"])
  for (const stage of ["reserve", "issue", "deliver", "uncertain"])
    test(
      "actual BFF/native acknowledgement is prompt with withheld " +
        stage +
        " for " +
        kind,
      async (t) => {
        t.mock.timers.enable({ apis: ["setTimeout"] });
        const held = deferred<unknown>(),
          recorded = deferred<void>(),
          requests = new Map<string, string>();
        let recordCalls = 0,
          reserves = 0,
          issues = 0,
          deliveries = 0,
          uncertainties = 0;
        const email = kind + "@example.test",
          issued = {
            proofId: "private-proof",
            token: "private-token",
            expiresAt: new Date(Date.now() + 1800000),
          };
        const issuer = {
          policy: "PASSWORD_RESET_V1",
          issue() {
            issues++;
            if (stage === "uncertain")
              return Promise.reject(Error("uncertain issuance"));
            return stage === "issue" ? held.promise : Promise.resolve(issued);
          },
        };
        const worker = {
          requireCurrent() {
            return Promise.resolve();
          },
          reserve() {
            reserves++;
            return stage === "reserve"
              ? held.promise
              : Promise.resolve(
                  kind === "absent"
                    ? null
                    : { operationId, status: "NEW", proof: { original: true } },
                );
          },
          deliver() {
            deliveries++;
            return stage === "deliver" ? held.promise : Promise.resolve();
          },
          complete() {
            return stage === "uncertain"
              ? Promise.reject(Error("uncertain terminal settlement"))
              : Promise.resolve();
          },
          uncertain() {
            uncertainties++;
            return stage === "uncertain" ? held.promise : Promise.resolve();
          },
        };
        const adapter = native.createNativeBrowserAccounts({
          registration: {},
          verification: {},
          reset: {},
          browserResetIssuer: issuer,
          resetRequest: {
            requireAvailable() {
              return Promise.resolve();
            },
            record(input: { operationId: string; email: string }) {
              recordCalls++;
              requests.set(input.operationId, input.email);
              recorded.resolve();
              return Promise.resolve({
                operationId,
                status: "REQUEST_RECORDED",
              });
            },
          },
          resetRate: {
            admit() {
              return Promise.resolve({
                operationId,
                decision: "ISSUE_ALLOWED",
              });
            },
          },
          resetRateProof() {
            return Promise.resolve({ original: true });
          },
          resetConsumptionProof() {
            throw Error("unused");
          },
        });
        const ports: BrowserAccountPorts = {
          admit() {
            return Promise.resolve({
              assertCurrent() {},
              requireCsrf() {
                return Promise.resolve();
              },
              begin() {
                return Promise.resolve({
                  assertCurrent() {},
                  confirmed() {
                    return Promise.resolve();
                  },
                  uncertain() {
                    return Promise.resolve();
                  },
                });
              },
            });
          },
          execute(action, input, signal) {
            assert.equal(action, "REQUEST_PASSWORD_RESET");
            return adapter.requestReset({ email: input.email }, signal);
          },
        };
        let response: Response | undefined;
        const pending = createBrowserAccountHandler(origin, ports)(
          new Request(origin + "/api/v1/auth/password-reset/request", {
            method: "POST",
            headers: { origin, "content-type": "application/json" },
            body: JSON.stringify({ email }),
          }),
          "REQUEST_PASSWORD_RESET",
        ).then((r) => {
          response = r;
          return r;
        });
        await recorded.promise;
        // A separately claimed worker may run before browser acknowledgement is delivered.
        const work = native.processBrowserResetRequest(
          { operationId, email },
          { issuer, authority: worker },
          new AbortController().signal,
        );
        await flush();
        assert.ok(
          response,
          "HTTP response must settle without advancing the five-second deadline",
        );
        assert.equal(response.status, 202);
        assert.deepEqual(await response.json(), {
          code: "RESET_REQUEST_ACCEPTED",
        });
        assert.equal(recordCalls, 1);
        assert.equal(requests.get(operationId), email);
        t.mock.timers.tick(6000);
        await flush();
        assert.equal((await pending).status, 202);
        assert.equal(recordCalls, 1);
        assert.equal(reserves, 1);
        if (stage === "uncertain") assert.equal(uncertainties, 1);
        if (kind === "absent" && stage !== "reserve") {
          assert.equal(issues, 0);
          assert.equal(deliveries, 0);
        }
        held.resolve(
          stage === "issue" ? issued : stage === "reserve" ? null : undefined,
        );
        await work;
      },
    );
