import { test, expect, type Page } from "@playwright/test";

const applicationId = "11111111-1111-4111-8111-111111111111";
const offerId = "22222222-2222-4222-8222-222222222222";
const jobId = "33333333-3333-4333-8333-333333333333";
const time = "2026-12-29T00:00:00.000Z";
const headers = { "Cache-Control": "no-store" };
const application = (id = applicationId, revision = 1) => ({
  id, jobId, jobRevision: 1, revision, state: "SUBMITTED", submittedAt: time,
});
const offer = () => ({
  id: offerId, jobId, applicationId, jobRevision: 1, applicationRevision: 1,
  revision: 1, state: "PENDING", grossMinor: "100", currency: "LKR",
  expiresAt: time, acceptedAt: null, expired: true,
});
async function session(page: Page, kind = "WORKER") {
  await page.route("**/api/v1/auth/session", r => r.fulfill({ headers, json: {
    code: "AUTHENTICATED",
    profileFacts: { version: "GIGZLK_MARKETPLACE_PROFILE_FACTS_V1", profiles: [{ kind, revision: 1 }] },
  } }));
}
const card = (page: Page, id: string) => page.locator("article").filter({ has: page.getByText("Reference: " + id, { exact: true }) });

test("application navigation restores cursor and limit by a fresh read, never cached detail rows", async ({ page }) => {
  await session(page);
  const ids = Array.from({ length: 20 }, (_, i) => "00000000-0000-4000-8000-" + String(i + 1).padStart(12, "0"));
  const requests: string[] = [];
  let pages = 0, release!: () => void, entered!: () => void;
  const held = new Promise<void>(r => { release = r; });
  const waiting = new Promise<void>(r => { entered = r; });
  await page.route("**/api/v1/applications/me?*", async r => {
    requests.push(r.request().url());
    const after = new URL(r.request().url()).searchParams.get("after");
    if (!after) return r.fulfill({ headers, json: { items: ids.map(id => application(id)), nextCursor: ids.at(-1) } });
    pages++;
    if (pages === 2) { entered(); await held; }
    return r.fulfill({ headers, json: { items: [application(applicationId, pages === 2 ? 3 : 1)], nextCursor: null } });
  });
  await page.route("**/api/v1/applications/" + applicationId, r => r.fulfill({ headers, json: application(applicationId, 2) }));
  await page.goto("/worker");
  await page.getByRole("button", { name: "Read records", exact: true }).click();
  await expect(page.getByText(/20 records in this authorized page/)).toBeVisible();
  await page.getByRole("button", { name: "Next records page" }).click();
  await card(page, applicationId).getByRole("button", { name: "View application details", exact: true }).click();
  await expect(page.getByText("SUBMITTED · Revision 2", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Back to My applications", exact: true }).click();
  await waiting;
  await expect(page.getByText("Loading current records…", { exact: true })).toBeVisible();
  await expect(page.locator("article")).toHaveCount(0);
  release();
  await expect(page.getByText("SUBMITTED · Revision 3", { exact: true })).toBeVisible();
  expect(new URL(requests.at(-1)!).searchParams.get("after")).toBe(ids.at(-1));
  expect(new URL(requests.at(-1)!).searchParams.get("limit")).toBe("20");
  await expect(page.getByRole("button", { name: "First page", exact: true })).toBeVisible();
});

test("offers link to their detail and related application with nested back navigation", async ({ page }) => {
  await session(page);
  let details = 0;
  await page.route("**/api/v1/offers?*", r => r.fulfill({ headers, json: { items: [offer()], nextCursor: null } }));
  await page.route("**/api/v1/offers/" + offerId, r => { details++; return r.fulfill({ headers, json: offer() }); });
  await page.route("**/api/v1/applications/" + applicationId, r => r.fulfill({ headers, json: application() }));
  await page.goto("/worker");
  await page.getByLabel("Dashboard record type").selectOption("offers.list");
  await page.getByLabel("Records per page").selectOption("50");
  await page.getByRole("button", { name: "Read records", exact: true }).click();
  await card(page, offerId).getByRole("button", { name: "View offer details", exact: true }).click();
  await expect(page.getByLabel("Offer reference", { exact: true })).toHaveValue(offerId);
  await card(page, offerId).getByRole("button", { name: "View related application", exact: true }).click();
  await expect(page.getByLabel("Application reference", { exact: true })).toHaveValue(applicationId);
  await expect(card(page, applicationId)).toBeVisible();
  await page.getByRole("button", { name: "Back to Offer detail", exact: true }).click();
  await expect(card(page, offerId)).toBeVisible();
  expect(details).toBe(2);
  await page.getByRole("button", { name: "Back to Offers for this account", exact: true }).click();
  await expect(page.getByLabel("Records per page")).toHaveValue("50");
  await expect(card(page, offerId)).toBeVisible();
  await expect(page.getByRole("button", { name: /accept|withdraw|review|create contract/i })).toHaveCount(0);
});

test("closed Publisher Jobs navigate through fresh owner detail and per-job applications only", async ({ page }) => {
  await session(page, "PUBLISHER");
  let jobs = 0;
  await page.route("**/api/v1/publisher/jobs?limit=20", r => {
    jobs++;
    return r.fulfill({ headers, json: { items: [{ id: jobId, title: "Owned closed Job", description: "Owner record", budgetMinor: 100, state: "CLOSED", revision: jobs, publishedAt: time }], nextCursor: null } });
  });
  await page.route("**/api/v1/jobs/" + jobId + "/applications?limit=20", r => r.fulfill({ headers, json: { items: [application()], nextCursor: null } }));
  await page.goto("/publisher");
  await page.getByRole("button", { name: "Read records", exact: true }).click();
  await card(page, jobId).getByRole("button", { name: "View job details", exact: true }).click();
  await expect(page.getByText("CLOSED · Revision 2", { exact: true })).toBeVisible();
  await card(page, jobId).getByRole("button", { name: "View applications for this job", exact: true }).click();
  await expect(page.getByLabel("Job reference", { exact: true })).toHaveValue(jobId);
  await expect(card(page, applicationId)).toBeVisible();
  await page.getByRole("button", { name: "Back to published job detail", exact: true }).click();
  await expect(page.getByText("CLOSED · Revision 3", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Back to My published jobs", exact: true }).click();
  await expect(page.getByText("CLOSED · Revision 4", { exact: true })).toBeVisible();
});

test("switching away from a held detail aborts it and a late response cannot replace another record", async ({ page }) => {
  await session(page);
  await page.addInitScript(() => {
    const original = window.fetch;
    const aborted: string[] = [];
    Object.assign(window, { dashboardAborted: aborted });
    window.fetch = (input, init) => {
      init?.signal?.addEventListener("abort", () => aborted.push(String(input)), { once: true });
      return original(input, init);
    };
  });
  let release!: () => void, entered!: () => void, finished!: () => void;
  const held = new Promise<void>(r => { release = r; });
  const waiting = new Promise<void>(r => { entered = r; });
  const attempted = new Promise<void>(r => { finished = r; });
  await page.route("**/api/v1/applications/me?*", r => r.fulfill({ headers, json: { items: [application(), application(offerId)], nextCursor: null } }));
  await page.route("**/api/v1/applications/" + applicationId, async r => {
    entered(); await held;
    await r.fulfill({ headers, json: application(applicationId, 99) }).catch(() => {});
    finished();
  });
  await page.route("**/api/v1/applications/" + offerId, r => r.fulfill({ headers, json: application(offerId, 2) }));
  await page.goto("/worker");
  await page.getByRole("button", { name: "Read records", exact: true }).click();
  await card(page, applicationId).getByRole("button", { name: "View application details", exact: true }).click();
  await waiting;
  await page.getByRole("button", { name: "Back to My applications", exact: true }).click();
  await card(page, offerId).getByRole("button", { name: "View application details", exact: true }).click();
  await expect(page.getByText("SUBMITTED · Revision 2", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { dashboardAborted: string[] }).dashboardAborted)).toContain("/api/v1/applications/" + applicationId);
  release(); await attempted;
  await expect(card(page, offerId)).toBeVisible();
  await expect(page.getByText("SUBMITTED · Revision 99", { exact: true })).toHaveCount(0);
});

for (const [status, code, message] of [
  [401, "SESSION_INVALID", "Sign in again to read your records"],
  [403, "FORBIDDEN", "Record unavailable or access not permitted"],
  [404, "NOT_FOUND", "Record unavailable or access not permitted"],
  [503, "AUTH_UNAVAILABLE", "Records temporarily unavailable"],
] as const) test(`navigation preserves sanitized ${status} on detail and a fresh back read`, async ({ page }) => {
  await session(page);
  let lists = 0;
  const failure = { status, headers, json: { code, ...(status === 503 ? { recovery: "PENDING" } : {}) } };
  await page.route("**/api/v1/applications/me?*", r => { lists++; return r.fulfill(lists === 1 ? { headers, json: { items: [application()], nextCursor: null } } : failure); });
  await page.route("**/api/v1/applications/" + applicationId, r => r.fulfill(failure));
  await page.goto("/worker");
  await page.getByRole("button", { name: "Read records", exact: true }).click();
  await card(page, applicationId).getByRole("button", { name: "View application details", exact: true }).click();
  await expect(page.getByText(message, { exact: false })).toBeVisible();
  await expect(page.locator("article")).toHaveCount(0);
  await page.getByRole("button", { name: "Back to My applications", exact: true }).click();
  await expect(page.getByText(message, { exact: false })).toBeVisible();
  await expect(page.locator("article")).toHaveCount(0);
  await expect(page.getByText("No records in this authorized page.", { exact: true })).toHaveCount(0);
  expect(lists).toBe(2);
});

test("owner Job missing from its fresh page never falls back to the old card", async ({ page }) => {
  await session(page, "PUBLISHER");
  let lists = 0;
  await page.route("**/api/v1/publisher/jobs?*", r => {
    lists++;
    return r.fulfill({ headers, json: { items: lists === 1 ? [{ id: jobId, title: "Previous owned Job", description: "Old owner page", budgetMinor: 100, state: "CLOSED", revision: 1, publishedAt: time }] : [], nextCursor: null } });
  });
  await page.goto("/publisher");
  await page.getByRole("button", { name: "Read records", exact: true }).click();
  await card(page, jobId).getByRole("button", { name: "View job details", exact: true }).click();
  await expect(page.getByText(/Record unavailable or access not permitted/)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Previous owned Job", exact: true })).toHaveCount(0);
});
