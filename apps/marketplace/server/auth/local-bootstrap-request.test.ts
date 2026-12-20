import test from "node:test";
import assert from "node:assert/strict";
import { localBootstrapRequest } from "./local-bootstrap-request.ts";
const env: Record<string, string | undefined> = process.env,
  previous = { ...env };
test.after(() => {
  for (const key of [
    "NODE_ENV",
    "BFF_PHASE3_ENABLED",
    "BFF_PHASE3_PROFILE",
    "MARKETPLACE_BFF_ORIGIN",
  ]) {
    if (previous[key] === undefined) delete env[key];
    else env[key] = previous[key];
  }
});
const enable = () =>
  Object.assign(env, {
    NODE_ENV: "development",
    BFF_PHASE3_ENABLED: "true",
    BFF_PHASE3_PROFILE: "LOCAL_REVIEWED_V1",
    MARKETPLACE_BFF_ORIGIN: "https://localhost:18444",
  });
const headers = {
  host: "localhost:18444",
  "x-forwarded-proto": "https",
  origin: "https://localhost:18444",
  "sec-fetch-site": "same-origin",
  cookie: "gigzlk-preauth=fixture-only",
};
test("local bootstrap reconstructs only exact gateway origin while retaining query/header/signal custody", () => {
  enable();
  const source = new Request("http://127.0.0.1:3000/api/v1/client-context", {
    headers,
  });
  const result = localBootstrapRequest(source);
  assert.equal(result.url, "https://localhost:18444/api/v1/client-context");
  assert.equal(result.headers.get("cookie"), source.headers.get("cookie"));
  const query = new Request(source.url + "?forbidden=true", { headers });
  assert.equal(
    new URL(localBootstrapRequest(query).url).search,
    "?forbidden=true",
  );
});
test("forwarded headers cannot bypass opt-in, remote-source, origin, method or fetch-site checks", () => {
  enable();
  for (const change of [
    { host: "elsewhere.test" },
    { "x-forwarded-proto": "http" },
    { "x-forwarded-proto": "https,http" },
    { "x-forwarded-host": "elsewhere.test" },
    { origin: "https://evil.test" },
    { "sec-fetch-site": "cross-site" },
  ]) {
    const source = new Request("http://127.0.0.1:3000/api/v1/client-context", {
      headers: new Headers(
        Object.entries({ ...headers, ...change }).filter(
          (entry): entry is [string, string] => typeof entry[1] === "string",
        ),
      ),
    });
    assert.equal(localBootstrapRequest(source), source);
  }
  for (const url of [
    "http://remote.test/api/v1/client-context",
    "http://127.0.0.1:3000/api/v1/auth/login",
  ]) {
    const source = new Request(url, { headers });
    assert.equal(localBootstrapRequest(source), source);
  }
  const post = new Request("http://127.0.0.1:3000/api/v1/client-context", {
    method: "POST",
    headers,
    body: "opaque",
  });
  assert.equal(localBootstrapRequest(post), post);
  for (const mode of ["production", "test"]) {
    env.NODE_ENV = mode;
    const source = new Request("http://127.0.0.1:3000/api/v1/client-context", {
      headers,
    });
    assert.equal(localBootstrapRequest(source), source);
  }
  enable();
  env.BFF_PHASE3_ENABLED = "false";
  const source = new Request("http://127.0.0.1:3000/api/v1/client-context", {
    headers,
  });
  assert.equal(localBootstrapRequest(source), source);
});
