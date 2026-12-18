import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseDiscovery,
  discoveryUrl,
  formatLkrMinor,
  safeReturn,
} from "../../lib/discovery.ts";
test("guide query keys serialize exactly with UUID cursor and no implicit filters", () => {
  const after = "11111111-1111-4111-8111-111111111111";
  const input = { q: "event & retail", limit: 20, after };
  assert.deepEqual(
    parseDiscovery(
      new URL(discoveryUrl(input), "https://fixture.test").searchParams,
    ),
    input,
  );
  assert.deepEqual(parseDiscovery(new URLSearchParams()), { limit: 20 });
  for (const query of [
    "category=events",
    "sort=pay",
    "minBudgetMinor=1",
    "q=a&q=b",
    "limit=0",
    "limit=101",
    "limit=1.5",
    "after=unknown",
    "q=" + "a".repeat(121),
  ])
    assert.throws(() => parseDiscovery(new URLSearchParams(query)));
});
test("money formatting preserves integer strings beyond Number range and known zero", () => {
  assert.equal(
    formatLkrMinor("90071992547409931234"),
    "LKR 900,719,925,474,099,312.34",
  );
  assert.equal(formatLkrMinor(25000), "LKR 250.00");
  assert.equal(formatLkrMinor("0"), "LKR 0.00");
  for (const value of [
    -1,
    1.2,
    Number.MAX_SAFE_INTEGER + 1,
    "1e3",
    "12.34",
    "-1",
    "01",
    "NaN",
  ])
    assert.throws(() => formatLkrMinor(value));
});
test("login return paths allow only known local destinations", () => {
  assert.equal(
    safeReturn("/jobs/11111111-1111-4111-8111-111111111111"),
    "/jobs/11111111-1111-4111-8111-111111111111",
  );
  for (const input of [
    "https://evil.test",
    "//evil.test",
    "/\\evil.test",
    "/jobs?returnTo=evil",
    "/%2f%2fevil",
    "/api/v1/auth/login",
    null,
  ])
    assert.equal(safeReturn(input), "/jobs");
});
