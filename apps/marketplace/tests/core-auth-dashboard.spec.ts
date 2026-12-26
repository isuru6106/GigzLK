import { test, expect } from "@playwright/test";
test("session unavailable and expired states never expose a dashboard or raw errors", async ({
  page,
}) => {
  let status = 503,
    code = "AUTH_UNAVAILABLE";
  await page.route("**/api/v1/auth/session", (r) =>
    r.fulfill({ status, json: { code } }),
  );
  await page.goto("/worker");
  await expect(
    page.getByRole("heading", { name: "Your worker dashboard" }),
  ).toBeVisible();
  await expect(
    page.getByText(/Authentication is temporarily unavailable/),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign out" })).toHaveCount(0);
  status = 401;
  code = "SESSION_UNAVAILABLE";
  await page.getByRole("button", { name: "Check current session" }).click();
  await expect(page.getByText(/Your session has expired/)).toBeVisible();
  status = 403;
  code = "FORBIDDEN";
  await page.getByRole("button", { name: "Check current session" }).click();
  await expect(page.getByText(/Access denied/)).toBeVisible();
  status = 200;
  code = "private-token-stack@example.test";
  await page.getByRole("button", { name: "Check current session" }).click();
  await expect(
    page.getByText(/Authentication is temporarily unavailable/),
  ).toBeVisible();
  await expect(page.locator("body")).not.toContainText(code);
});
test("session loading, Worker/Employer boundaries and unavailable records are explicit", async ({
  page,
}) => {
  let release!: () => void;
  const held = new Promise<void>((r) => {
    release = r;
  });
  await page.route("**/api/v1/auth/session", async (r) => {
    await held;
    return r.fulfill({ json: { code: "AUTHENTICATED" } });
  });
  await page.goto("/publisher");
  await expect(page.getByText("Checking your current session…")).toBeVisible();
  release();
  await expect(
    page.getByRole("heading", { name: "Dashboard permissions unavailable" }),
  ).toBeVisible();
  await expect(
    page.getByText(/Publisher permission cannot be verified/),
  ).toBeVisible();
  await expect(
    page.getByText("No records loaded. This is not a confirmed empty account."),
  ).toHaveCount(3);
  await page.goto("/worker");
  await expect(
    page.getByText(/Worker permission cannot be verified/),
  ).toBeVisible();
  await expect(page.getByText(/live checkout remains gated/)).toBeVisible();
});
test("confirmed logout clears session UI; unavailable logout stays quarantined after reload", async ({
  page,
}) => {
  let complete = false,
    posts = 0;
  await page.route("**/api/v1/auth/session", (r) =>
    r.fulfill({ json: { code: "AUTHENTICATED" } }),
  );
  await page.route("**/api/v1/client-context", (r) =>
    r.fulfill({ json: { csrfToken: "a".repeat(43) } }),
  );
  await page.route("**/api/v1/auth/logout", (r) => {
    posts++;
    expect(r.request().postData()).toBeNull();
    return r.fulfill({
      status: complete ? 200 : 503,
      json: { code: complete ? "LOGOUT_COMPLETE" : "AUTH_UNAVAILABLE" },
    });
  });
  await page.goto("/worker");
  if (await page.getByRole("button", { name: "Open menu" }).isVisible())
    await page.getByRole("button", { name: "Open menu" }).click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(
    page.getByText(/Original operation recovery pending/),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByText(/Original operation recovery pending/),
  ).toBeVisible();
  expect(posts).toBe(1);
  // Independent fresh browser state for a separate confirmed logout scenario.
  await page.evaluate(() => localStorage.clear());
  complete = true;
  await page.reload();
  if (await page.getByRole("button", { name: "Open menu" }).isVisible())
    await page.getByRole("button", { name: "Open menu" }).click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(
    page.getByText("You are signed out. Sign in to continue."),
  ).toBeVisible();
  expect(posts).toBe(2);
});
test("registration and login use existing cookie-confirmed flows without leaking submitted values", async ({
  page,
}) => {
  let session = false;
  await page.route("**/api/v1/client-context", (r) =>
    r.fulfill({ json: { csrfToken: "a".repeat(43) } }),
  );
  await page.route("**/api/v1/auth/session", (r) =>
    r.fulfill({
      status: session ? 200 : 401,
      json: { code: session ? "AUTHENTICATED" : "SESSION_UNAVAILABLE" },
    }),
  );
  await page.route("**/api/v1/auth/register", (r) =>
    r.fulfill({ status: 201, json: { code: "REGISTERED" } }),
  );
  await page.goto("/register");
  await page.getByRole("button", { name: "Prepare secure context" }).click();
  await page.getByLabel("Email", { exact: true }).fill("fixture@example.test");
  await page.getByLabel("Password", { exact: true }).fill("synthetic-password");
  await page.getByRole("button", { name: "Submit account action" }).click();
  await expect(
    page.getByText("REGISTERED. No automatic next action was performed."),
  ).toBeVisible();
  await page.route("**/api/v1/auth/login", (r) => {
    session = true;
    return r.fulfill({ status: 202, json: { code: "SIGN_IN_COOKIE_PENDING" } });
  });
  await page.goto("/login");
  await page.getByRole("button", { name: "Prepare secure context" }).click();
  await page.getByLabel("Email", { exact: true }).fill("fixture@example.test");
  await page.getByLabel("Password", { exact: true }).fill("synthetic-password");
  await page.getByRole("button", { name: "Submit account action" }).click();
  await expect(
    page.getByText(
      "Session cookie confirmed. Protected search still requires current permission.",
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Worker dashboard", exact: true }),
  ).toBeVisible();
  await expect(page.locator("body")).not.toContainText("synthetic-password");
  session = false;
  await page.evaluate(() =>
    window.dispatchEvent(new Event("gigzlk:session-changed")),
  );
  await expect(page.getByText(/Your session has expired/)).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Worker dashboard", exact: true }),
  ).toHaveCount(0);
});
test("503 credential result exposes only fixed status and retains original operation", async ({
  page,
}) => {
  let posts = 0;
  await page.route("**/api/v1/auth/session", (r) =>
    r.fulfill({ status: 503, json: { code: "AUTH_UNAVAILABLE" } }),
  );
  await page.route("**/api/v1/client-context", (r) =>
    r.fulfill({ json: { csrfToken: "a".repeat(43) } }),
  );
  await page.route("**/api/v1/auth/login", (r) => {
    posts++;
    return r.fulfill({
      status: 503,
      json: {
        code: "AUTH_UNAVAILABLE",
        stack: "private-stack",
        token: "private-token",
        email: "private@example.test",
      },
    });
  });
  await page.goto("/login");
  await page.getByRole("button", { name: "Prepare secure context" }).click();
  await page.getByLabel("Email", { exact: true }).fill("fixture@example.test");
  await page.getByLabel("Password", { exact: true }).fill("synthetic-password");
  await page.getByRole("button", { name: "Submit account action" }).click();
  await expect(
    page.getByText(
      /Authentication unavailable or original operation recovery pending/,
    ),
  ).toBeVisible();
  await expect(page.locator("body")).not.toContainText("private-");
  await page.reload();
  await page.getByRole("button", { name: "Prepare secure context" }).click();
  await expect(page.getByLabel("Password", { exact: true })).toHaveCount(0);
  expect(posts).toBe(1);
});
test("invalid credentials render a fixed denial and retain recovery ownership", async ({
  page,
}) => {
  await page.route("**/api/v1/client-context", (r) =>
    r.fulfill({ json: { csrfToken: "a".repeat(43) } }),
  );
  await page.route("**/api/v1/auth/session", (r) =>
    r.fulfill({ status: 401, json: { code: "SESSION_UNAVAILABLE" } }),
  );
  await page.route("**/api/v1/auth/login", (r) =>
    r.fulfill({ status: 401, json: { code: "INVALID_CREDENTIALS" } }),
  );
  await page.goto("/login");
  await page.getByRole("button", { name: "Prepare secure context" }).click();
  await page.getByLabel("Email", { exact: true }).fill("fixture@example.test");
  await page.getByLabel("Password", { exact: true }).fill("synthetic-password");
  await page.getByRole("button", { name: "Submit account action" }).click();
  await expect(
    page.getByText(/Sign-in was denied \(INVALID_CREDENTIALS\)/),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Worker dashboard", exact: true }),
  ).toHaveCount(0);
});
test("cross-tab invalidation fences late session hydration", async ({
  page,
}) => {
  let resolve!: () => void;
  const wait = new Promise<void>((r) => {
    resolve = r;
  });
  await page.route("**/api/v1/auth/session", async (r) => {
    await wait;
    await r.fulfill({ json: { code: "AUTHENTICATED" } }).catch(() => {});
  });
  await page.goto("/worker");
  await expect(page.getByText("Checking your current session…")).toBeVisible();
  await page.evaluate(() => {
    const key = "gigzlk.phase3.browser.v1";
    localStorage.setItem(
      key,
      JSON.stringify({ version: 1, state: "UNCERTAIN", owner: "other-tab" }),
    );
    window.dispatchEvent(new StorageEvent("storage", { key }));
  });
  resolve();
  await expect(
    page.getByText(/Original operation recovery pending/),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign out" })).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Dashboard permissions unavailable" }),
  ).toHaveCount(0);
});

test('verified Marketplace profile facts render only minimal metadata and clear after session denial',async({page})=>{
 let revoked=false;await page.route('**/api/v1/auth/session',r=>r.fulfill({status:revoked?401:200,headers:{'Cache-Control':'no-store'},json:revoked?{code:'SESSION_INVALID'}:{code:'AUTHENTICATED',profileFacts:{version:'GIGZLK_MARKETPLACE_PROFILE_FACTS_V1',profiles:[{kind:'WORKER',revision:4}]}}}));
 await page.goto('/worker');await expect(page.getByRole('heading',{name:'Active profile verified'})).toBeVisible();await expect(page.getByText(/Worker profile revision 4/)).toBeVisible();await expect(page.getByText('No records loaded. This is not a confirmed empty account.')).toHaveCount(3);
 revoked=true;await page.getByRole('button',{name:'Check current session'}).click();await expect(page.getByText(/Your session has expired/)).toBeVisible();await expect(page.getByRole('heading',{name:'Active profile verified'})).toHaveCount(0);await expect(page.getByText(/Worker profile revision 4/)).toHaveCount(0);
});
test('Admin and MFA fields cannot forge Marketplace profile facts or dashboard access',async({page})=>{
 await page.route('**/api/v1/auth/session',r=>r.fulfill({status:200,headers:{'Cache-Control':'no-store'},json:{code:'AUTHENTICATED',profileFacts:{version:'GIGZLK_MARKETPLACE_PROFILE_FACTS_V1',profiles:[{kind:'ADMIN',revision:1}]},mfa:true}}));await page.goto('/publisher');await expect(page.getByText(/Authentication is temporarily unavailable/)).toBeVisible();await expect(page.getByRole('heading',{name:'Active profile verified'})).toHaveCount(0);await expect(page.getByRole('button',{name:'Sign out'})).toHaveCount(0);
});
