import { test, expect, type Page } from "@playwright/test";
const id = "11111111-1111-4111-8111-111111111111";
const second = "22222222-2222-4222-8222-222222222222";
async function session(page: Page) {
  await page.route("**/api/v1/auth/session", (r) =>
    r.fulfill({ json: { code: "AUTHENTICATED" } }),
  );
}
async function read(page: Page, label: string) {
  await page.getByLabel(label, { exact: true }).fill(id);
  await page
    .getByRole("button", { name: "Read current record", exact: true })
    .click();
}
test("Learning course and zero progress are read summaries; paths and mutations stay gated", async ({
  page,
}) => {
  await session(page);
  const paths: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/v1/learning")) {
      expect(r.method()).toBe("GET");
      paths.push(r.url());
    }
  });
  await page.route("**/api/v1/learning/courses/" + id, (r) =>
    r.fulfill({
      json: {
        id,
        state: "PUBLISHED",
        revision: "2",
        title: "Contract-backed course",
        count: 2,
        evidence: "COURSE_CATALOG_ONLY",
      },
    }),
  );
  await page.route("**/api/v1/learning/courses/" + id + "/progress", (r) =>
    r.fulfill({
      json: {
        id,
        state: "IN_PROGRESS",
        revision: "1",
        count: 0,
        evidence: "SELF_REPORTED_LESSON_ACKNOWLEDGEMENT",
      },
    }),
  );
  await page.goto("/learning");
  await read(page, "Course ID");
  await expect(
    page.getByRole("heading", { name: "Contract-backed course" }),
  ).toBeVisible();
  await expect(page.getByText("Lessons in course: 2")).toBeVisible();
  await page.getByLabel("Learning view").selectOption("progress");
  await expect(
    page.getByRole("heading", { name: "Contract-backed course" }),
  ).toHaveCount(0);
  await read(page, "Course ID");
  await expect(
    page.getByText("Self-reported lesson acknowledgements: 0"),
  ).toBeVisible();
  await expect(page.getByText(/not assessment certification/)).toBeVisible();
  await expect(page.getByText(/No browser path catalogue/)).toBeVisible();
  expect(paths).toHaveLength(2);
});
test("Learning missing provider and malicious error fields stay unavailable, never empty success", async ({
  page,
}) => {
  await session(page);
  await page.route("**/api/v1/learning/courses/" + id, (r) =>
    r.fulfill({
      status: 503,
      json: {
        code: "AUTH_UNAVAILABLE",
        token: "private-token",
        stack: "private-stack",
        email: "private@example.test",
      },
    }),
  );
  await page.goto("/learning");
  await read(page, "Course ID");
  await expect(
    page.getByText(/Service unavailable \(503 AUTH_UNAVAILABLE\)/),
  ).toBeVisible();
  await expect(page.locator("body")).not.toContainText("private-");
  await expect(page.getByRole("article")).toHaveCount(0);
});
test("Payment read supports version zero while live checkout and intent status stay gated", async ({
  page,
}) => {
  await session(page);
  let posts = 0;
  page.on("request", (r) => {
    if (r.method() === "POST") posts++;
  });
  await page.route("**/api/v1/payments/" + id, (r) =>
    r.fulfill({
      json: {
        paymentId: id,
        assignmentId: second,
        grossMinor: "1000",
        currency: "LKR",
        version: 0,
        holdActive: true,
        fundedAt: null,
        approvedAt: null,
        releasedAt: null,
      },
    }),
  );
  await page.goto("/payments");
  await read(page, "Payment record ID");
  await expect(page.getByText("Version 0", { exact: true })).toBeVisible();
  await expect(page.getByText("Active hold", { exact: true })).toBeVisible();
  await expect(page.getByText(/not PayHere checkout/)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Live checkout unavailable" }),
  ).toBeDisabled();
  expect(posts).toBe(0);
});
test("Chat empty page is distinct from outage and tombstones cannot resurrect on refresh", async ({
  page,
}) => {
  await session(page);
  let rows: unknown[] = [];
  await page.route("**/api/v1/chat/conversations/" + id + "/messages?after=0", (r) =>
    r.fulfill({ json: rows }),
  );
  await page.goto("/chat");
  await read(page, "Conversation ID");
  await expect(
    page.getByText(/No messages in this authorized history page/),
  ).toBeVisible();
  rows = [
    {
      sequence: "1",
      senderId: second,
      text: null,
      createdAt: "2026-12-24T00:00:00.000Z",
    },
  ];
  await page
    .getByRole("button", { name: "Read current record", exact: true })
    .click();
  await expect(
    page.getByText("Message unavailable", { exact: true }),
  ).toBeVisible();
  rows = [
    {
      sequence: "1",
      senderId: second,
      text: "stale private text",
      createdAt: "2026-12-24T00:00:00.000Z",
    },
  ];
  await page
    .getByRole("button", { name: "Read current record", exact: true })
    .click();
  await expect(
    page.getByText("Message unavailable", { exact: true }),
  ).toBeVisible();
  await expect(page.locator("body")).not.toContainText("stale private text");
  await expect(
    page.getByText(/Live redaction relay remains disabled/),
  ).toBeVisible();
});
test("Inbox shell never invents a browser endpoint or empty inbox result", async ({
  page,
}) => {
  await session(page);
  const inbox: string[] = [];
  page.on("request", (r) => {
    if (/\/api\/v1\/notifications/.test(r.url())) inbox.push(r.url());
  });
  await page.goto("/notifications");
  await expect(page.getByText(/not a confirmed empty inbox/)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Inbox unavailable" }),
  ).toBeDisabled();
  await expect(
    page.getByRole("list", { name: "Notification list" }).getByRole("listitem"),
  ).toHaveCount(0);
  expect(inbox).toEqual([]);
});
test("read loading and late response cannot outlive session revocation", async ({
  page,
}) => {
  let valid = true,
    release!: () => void;
  const wait = new Promise<void>((r) => {
    release = r;
  });
  await page.route("**/api/v1/auth/session", (r) =>
    r.fulfill({
      status: valid ? 200 : 401,
      json: { code: valid ? "AUTHENTICATED" : "SESSION_UNAVAILABLE" },
    }),
  );
  await page.route("**/api/v1/payments/" + id, async (r) => {
    await wait;
    await r
      .fulfill({
        json: {
          paymentId: id,
          assignmentId: id,
          grossMinor: "1000",
          currency: "LKR",
          version: 0,
          holdActive: false,
          fundedAt: null,
          approvedAt: null,
          releasedAt: null,
        },
      })
      .catch(() => {});
  });
  await page.goto("/payments");
  await read(page, "Payment record ID");
  await expect(
    page.getByText("Loading current record…", { exact: true }),
  ).toBeVisible();
  valid = false;
  await page.getByRole("button", { name: "Check current session" }).click();
  release();
  await expect(page.getByText(/Your session has expired/)).toBeVisible();
  await expect(
    page.getByRole("article", { name: "Payment record" }),
  ).toHaveCount(0);
});
for (const [status, message] of [
  [401, "Sign in required (401)"],
  [403, "Access denied (403 FORBIDDEN)"],
] as const)
  test(`feature resource ${status} is distinct from unavailability`, async ({
    page,
  }) => {
    await session(page);
    await page.route("**/api/v1/payments/" + id, (r) =>
      r.fulfill({
        status,
        json: {
          code: status === 401 ? "SESSION_INVALID" : "FORBIDDEN",
          stack: "private-stack",
        },
      }),
    );
    await page.goto("/payments");
    await read(page, "Payment record ID");
    await expect(page.getByText(message, { exact: false })).toBeVisible();
    await expect(page.locator("body")).not.toContainText("private-stack");
  });
test("protected filters send exact AND selectors with deterministic response synchronization", async ({
  page,
}) => {
  await session(page);
  const calls: string[] = [];
  await page.route("**/api/v1/jobs?**", (r) => {
    calls.push(r.request().url());
    return r.fulfill({ json: { items: [], nextCursor: null } });
  });
  await page.goto("/search");
  const form = page.locator("#protected-search");
  await form.getByLabel("Category", { exact: true }).selectOption("EVENTS");
  await form
    .getByLabel("Location (district)", { exact: true })
    .selectOption("LK-11");
  await form.getByLabel("Shift type", { exact: true }).selectOption("NIGHT");
  const response = page.waitForResponse((r) =>
    r.url().includes("/api/v1/jobs?"),
  );
  await form
    .getByRole("button", { name: "Search protected listings", exact: true })
    .click();
  expect((await response).status()).toBe(200);
  await expect(form).toHaveAttribute("data-read-state", "success");
  await expect(
    form.getByText("No open listings match this protected search."),
  ).toBeVisible();
  expect(Object.fromEntries(new URL(calls[0]).searchParams)).toEqual({
    sort: "id_asc",
    category: "EVENTS",
    location: "LK-11",
    shiftType: "NIGHT",
    limit: "20",
  });
  expect(calls).toHaveLength(1);
});
test("unconfigured feature pages and role-unverified dashboards stay locked", async ({
  page,
}) => {
  for (const path of ["/learning", "payments", "chat"]) {
    await page.goto(path.startsWith("/") ? path : "/" + path);
    await expect(
      page.getByText(/Authentication is temporarily unavailable/),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Read current record", exact: true }),
    ).toHaveCount(0);
  }
  await session(page);
  for (const path of ["/worker", "/publisher"]) {
    await page.goto(path);
    await expect(
      page.getByRole("heading", { name: "Dashboard permissions unavailable" }),
    ).toBeVisible();
  }
});
