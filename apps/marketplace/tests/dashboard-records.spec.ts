import { test, expect, type Page } from "@playwright/test";
const id = "11111111-1111-4111-8111-111111111111",
  other = "22222222-2222-4222-8222-222222222222",
  time = "2026-12-29T00:00:00.000Z";
const headers = { "Cache-Control": "no-store" };
async function session(page: Page, kind = "WORKER") {
  await page.route("**/api/v1/auth/session", (r) =>
    r.fulfill({
      headers,
      json: {
        code: "AUTHENTICATED",
        profileFacts: {
          version: "GIGZLK_MARKETPLACE_PROFILE_FACTS_V1",
          profiles: [{ kind, revision: 4 }],
        },
      },
    }),
  );
}
test("verified profile metadata alone performs no reads and cannot unlock an absent record binding", async ({
  page,
}) => {
  await session(page);
  let reads = 0;
  page.on("request", (r) => {
    if (r.url().includes("/api/v1/applications/me")) reads++;
  });
  await page.goto("/worker");
  await expect(page.getByText(/Worker profile revision 4/)).toBeVisible();
  expect(reads).toBe(0);
  await page.getByRole("button", { name: "Read records", exact: true }).click();
  await expect(page.getByText(/Records temporarily unavailable/)).toBeVisible();
  expect(reads).toBe(1);
  await expect(
    page.getByText("No records in this authorized page.", { exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Contracts and schedules locked" }),
  ).toBeVisible();
});
test("authorized Worker empty page is clean and not an error banner", async ({
  page,
}) => {
  await session(page);
  await page.route("**/api/v1/applications/me?limit=20", (r) =>
    r.fulfill({ headers, json: { items: [], nextCursor: null } }),
  );
  await page.goto("/worker");
  await page.getByRole("button", { name: "Read records", exact: true }).click();
  await expect(
    page.getByText("No records in this authorized page.", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText(/Records temporarily unavailable/)).toHaveCount(
    0,
  );
  await expect(
    page.getByRole("button", { name: "Next records page" }),
  ).toBeDisabled();
});
test("Publisher-owned closed Jobs and exact job applications use only BFF resource selectors", async ({
  page,
}) => {
  await session(page, "PUBLISHER");
  const paths: string[] = [];
  await page.route("**/api/v1/publisher/jobs?limit=20", (r) => {
    paths.push(r.request().url());
    return r.fulfill({
      headers,
      json: {
        items: [
          {
            id,
            title: "An owned closed listing",
            description: "Actual record fixture",
            budgetMinor: 100,
            state: "CLOSED",
            revision: 2,
            publishedAt: time,
          },
        ],
        nextCursor: null,
      },
    });
  });
  await page.route("**/api/v1/jobs/" + id + "/applications?limit=20", (r) => {
    paths.push(r.request().url());
    return r.fulfill({ headers, json: { items: [], nextCursor: null } });
  });
  await page.goto("/publisher");
  await page.getByRole("button", { name: "Read records", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "An owned closed listing" }),
  ).toBeVisible();
  await expect(page.getByText("CLOSED · Revision 2")).toBeVisible();
  await page
    .getByLabel("Dashboard record type")
    .selectOption("applications.job");
  await page.getByLabel("Job reference", { exact: true }).fill(id);
  await page.getByRole("button", { name: "Read records", exact: true }).click();
  await expect(
    page.getByText("No records in this authorized page.", { exact: true }),
  ).toBeVisible();
  expect(paths).toHaveLength(2);
  for (const path of paths)
    expect([...new URL(path).searchParams.keys()]).toEqual(["limit"]);
});
test("participant applications and offers preserve allowed historical facts without identity or assignment claims", async ({
  page,
}) => {
  await session(page);
  await page.route("**/api/v1/applications/" + id, (r) =>
    r.fulfill({
      headers,
      json: {
        id,
        jobId: other,
        jobRevision: 2,
        revision: 3,
        state: "WITHDRAWN",
        submittedAt: time,
      },
    }),
  );
  await page.route("**/api/v1/offers/" + id, (r) =>
    r.fulfill({
      headers,
      json: {
        id,
        jobId: other,
        applicationId: other,
        jobRevision: 2,
        applicationRevision: 3,
        revision: 4,
        state: "ACCEPTED",
        grossMinor: "2147483647",
        currency: "LKR",
        expiresAt: time,
        acceptedAt: time,
        expired: false,
      },
    }),
  );
  await page.goto("/worker");
  await page
    .getByLabel("Dashboard record type")
    .selectOption("applications.read");
  await page.getByLabel("Application reference", { exact: true }).fill(id);
  await page.getByRole("button", { name: "Read records", exact: true }).click();
  await expect(page.getByText("WITHDRAWN · Revision 3")).toBeVisible();
  await page.getByLabel("Dashboard record type").selectOption("offers.read");
  await page.getByLabel("Offer reference", { exact: true }).fill(id);
  await page.getByRole("button", { name: "Read records", exact: true }).click();
  await expect(page.getByText("2147483647 LKR minor units")).toBeVisible();
  await expect(
    page.getByText(/Acceptance recorded; no assignment/),
  ).toBeVisible();
  await expect(page.getByText(/both participant positions/)).toBeVisible();
});
for (const [status, body, message] of [
  [401, { code: "SESSION_INVALID" }, "Sign in again to read your records"],
  [403, { code: "FORBIDDEN" }, "Record unavailable or access not permitted"],
  [404, { code: "NOT_FOUND" }, "Record unavailable or access not permitted"],
  [
    503,
    {
      code: "AUTH_UNAVAILABLE",
      recovery: "PENDING",
      detail: "private DB error",
    },
    "Records temporarily unavailable",
  ],
] as const)
  test(`dashboard ${status} is sanitized and never shown as empty`, async ({
    page,
  }) => {
    await session(page);
    await page.route("**/api/v1/applications/me?limit=20", (r) =>
      r.fulfill({ status, headers, json: body }),
    );
    await page.goto("/worker");
    await page
      .getByRole("button", { name: "Read records", exact: true })
      .click();
    await expect(page.getByText(message, { exact: false })).toBeVisible();
    await expect(
      page.getByText("No records in this authorized page.", { exact: true }),
    ).toHaveCount(0);
    await expect(page.locator("body")).not.toContainText("private DB error");
  });
test("page cursor controls and limit bounds preserve exact owner-list contract", async ({
  page,
}) => {
  await session(page);
  const ids = Array.from(
      { length: 20 },
      (_, i) => "00000000-0000-4000-8000-" + String(i + 1).padStart(12, "0"),
    ),
    paths: string[] = [];
  await page.route("**/api/v1/applications/me?*", (r) => {
    paths.push(r.request().url());
    const after = new URL(r.request().url()).searchParams.get("after");
    return r.fulfill({
      headers,
      json: after
        ? { items: [], nextCursor: null }
        : {
            items: ids.map((id) => ({
              id,
              jobId: other,
              jobRevision: 1,
              revision: 1,
              state: "SUBMITTED",
              submittedAt: time,
            })),
            nextCursor: ids.at(-1),
          },
    });
  });
  await page.goto("/worker");
  await page.getByRole("button", { name: "Read records", exact: true }).click();
  await expect(
    page.getByText(/20 records in this authorized page/),
  ).toBeVisible();
  const next = page.waitForResponse((r) => r.url().includes("after="));
  await page.getByRole("button", { name: "Next records page" }).click();
  await next;
  await expect(
    page.getByText("No records in this authorized page.", { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "First page" })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Next records page" }),
  ).toBeDisabled();
  expect(new URL(paths[1]).searchParams.get("after")).toBe(ids.at(-1));
  await page.getByLabel("Records per page").evaluate((node) => {
    const option = document.createElement("option");
    option.value = "101";
    node.append(option);
  });
  await page.getByLabel("Records per page").selectOption("101");
  await page.getByRole("button", { name: "Read records", exact: true }).click();
  await expect(
    page.getByText(/Invalid record reference or pagination/),
  ).toBeVisible();
  expect(paths).toHaveLength(2);
});
test("session loss aborts a held read and removes profile metadata and old records", async ({
  page,
}) => {
  let revoked = false,
    release!: () => void;
  const held = new Promise<void>((r) => {
    release = r;
  });
  await page.route("**/api/v1/auth/session", (r) =>
    r.fulfill({
      status: revoked ? 401 : 200,
      headers,
      json: revoked
        ? { code: "SESSION_INVALID" }
        : {
            code: "AUTHENTICATED",
            profileFacts: {
              version: "GIGZLK_MARKETPLACE_PROFILE_FACTS_V1",
              profiles: [{ kind: "PUBLISHER", revision: 4 }],
            },
          },
    }),
  );
  await page.route("**/api/v1/publisher/jobs?limit=20", async (r) => {
    await held;
    await r
      .fulfill({
        headers,
        json: {
          items: [
            {
              id,
              title: "Stale private listing",
              description: "Old snapshot",
              budgetMinor: 100,
              state: "OPEN",
              revision: 1,
              publishedAt: time,
            },
          ],
          nextCursor: null,
        },
      })
      .catch(() => {});
  });
  await page.goto("/publisher");
  await page.getByRole("button", { name: "Read records", exact: true }).click();
  await expect(
    page.getByText("Loading current records…", { exact: true }),
  ).toBeVisible();
  revoked = true;
  await page.getByRole("button", { name: "Check current session" }).click();
  release();
  await expect(page.getByText(/Your session has expired/)).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Stale private listing" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Read records", exact: true }),
  ).toHaveCount(0);
});
test("malformed and extra browser fields fail unavailable without private messages", async ({
  page,
}) => {
  await session(page);
  await page.route("**/api/v1/applications/me?limit=20", (r) =>
    r.fulfill({
      headers,
      json: {
        items: [
          {
            id,
            jobId: other,
            jobRevision: 1,
            revision: 1,
            state: "SUBMITTED",
            submittedAt: time,
            applicantId: other,
            message: "private application message",
          },
        ],
        nextCursor: null,
      },
    }),
  );
  await page.goto("/worker");
  await page.getByRole("button", { name: "Read records", exact: true }).click();
  await expect(page.getByText(/Records temporarily unavailable/)).toBeVisible();
  await expect(page.locator("body")).not.toContainText(
    "private application message",
  );
});
