import { test } from "node:test";
import assert from "node:assert/strict";
import { protectedSearch } from "../../lib/protected-search.ts";
import { createChatTombstones } from "../../lib/chat-tombstones.ts";
import { parseDiscovery, discoveryUrl } from "../../lib/discovery.ts";
import { createBrowserServices } from "../../../../packages/bff/browser.ts";
import { requestSpec } from "../../../../packages/bff/service-contracts.ts";
const id = "11111111-1111-4111-8111-111111111111";
test("anonymous allowlist strips extra object keys and rejects protected/unsupported URL selectors", async () => {
  assert.equal(
    discoveryUrl({ q: "paint", limit: 20, sort: "newest", minPay: 1 }),
    "/jobs?q=paint&limit=20",
  );
  for (const key of [
    "minPay",
    "maxPay",
    "sort",
    "category",
    "location",
    "shiftType",
  ])
    assert.throws(() => parseDiscovery(new URLSearchParams(`${key}=x`)));
  for (const query of ["after=", "q=a&q=b", "limit=01", "limit=101"])
    assert.throws(() => parseDiscovery(new URLSearchParams(query)));
  let outbound;
  const client = createBrowserServices(async (path, init) => {
    outbound = { path, init };
    return Response.json({ items: [], nextCursor: null });
  });
  assert.equal(
    (
      await client.call(
        "jobs.list",
        parseDiscovery(
          new URLSearchParams("q=paint&after=" + id + "&limit=10"),
        ),
      )
    ).kind,
    "success",
  );
  assert.equal(outbound.path, `/api/v1/jobs?q=paint&after=${id}&limit=10`);
  assert.equal(outbound.init.cache, "no-store");
  assert.equal(outbound.init.redirect, "error");
});
for (const sort of [
  "id_asc",
  "id_desc",
  "pay_asc",
  "pay_desc",
  "newest",
  "oldest",
])
  test(`protected ${sort} uses exact BFF/native names and integer minor units`, async () => {
    const input = protectedSearch(
      new URLSearchParams(`minPay=1&maxPay=2147483647&sort=${sort}&limit=20`),
    );
    const native = requestSpec("jobs.list", input);
    assert.match(native.path, /minBudgetMinor=1&maxBudgetMinor=2147483647/);
    assert.match(native.path, new RegExp("sort=" + sort));
    let path;
    const result = await createBrowserServices(async (p) => {
      path = p;
      return Response.json({ items: [], nextCursor: null });
    }).call("jobs.list", input);
    assert.equal(result.kind, "success");
    assert.equal(
      new URL(path, "https://fixture.test").pathname,
      "/api/v1/jobs",
    );
    assert.equal(
      new URL(path, "https://fixture.test").searchParams.get("sort"),
      sort,
    );
  });
test("protected unsupported selectors reject explicitly; safe errors stay distinct without retry", async () => {
  for (const key of ["category", "location", "shiftType"])
    assert.throws(
      () => protectedSearch(new URLSearchParams(`${key}=test`)),
      /not supported/,
    );
  for (const query of [
    "minPay=0",
    "maxPay=1.5",
    "minPay=02",
    "sort=salary",
    "minPay=3&maxPay=2",
  ])
    assert.throws(() => protectedSearch(new URLSearchParams(query)));
  for (const [status, kind] of [
    [401, "unauthorized"],
    [403, "forbidden"],
    [503, "unavailable"],
  ]) {
    let calls = 0;
    assert.equal(
      (
        await createBrowserServices(async () => {
          calls++;
          return Response.json({ code: "fixture" }, { status });
        }).call("jobs.list", { sort: "newest" })
      ).kind,
      kind,
    );
    assert.equal(calls, 1);
  }
});
test("HTTP pages, stale duplicate ACKs and optimistic content cannot resurrect a scoped tombstone", () => {
  const cache = createChatTombstones(4),
    message = {
      sequence: "1",
      senderId: "worker",
      text: "private original",
      createdAt: "2026-12-18T00:00:00.000Z",
    };
  assert.equal(cache.merge(id, [message])[0].text, "private original");
  assert.equal(cache.merge(id, [{ ...message, text: null }])[0].deleted, true);
  let notified = 0;
  const unsubscribe = cache.subscribe(() => { notified++; });
  assert.equal(cache.merge(id, [message, message])[0].text, null);
  assert.equal(cache.read(id, '1').text, null); // Both page views consult this snapshot.
  assert.equal(notified, 1); assert.ok(cache.snapshot() > 0); unsubscribe();
  assert.equal(
    cache.merge(id, [{ ...message, sequence: "2" }, message])[1].text,
    null,
  );
  assert.equal(
    cache.merge("other-conversation", [message])[0].text,
    "private original",
  );
  assert.throws(
    () => cache.merge(id, [{ ...message, senderId: "changed" }]),
    /identity/,
  );
  cache.merge(id, [{ ...message, sequence: "3" }]);
  assert.throws(
    () => cache.merge(id, [{ ...message, sequence: "4" }]),
    /refresh/,
  );
  assert.equal(cache.merge(id, [message])[0].text, null);
});
