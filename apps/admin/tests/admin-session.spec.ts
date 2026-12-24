import { test, expect } from "@playwright/test";
test("Admin login and logout stay unavailable without receiver/custody/MFA contracts", async ({
  page,
  request,
}) => {
  const posts: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST") posts.push(r.url());
  });
  await page.goto("/login");
  await expect(
    page.getByRole("button", { name: "Admin login unavailable" }),
  ).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Admin logout unavailable" }),
  ).toBeDisabled();
  await expect(
    page.locator("input[type=password],input[type=email]"),
  ).toHaveCount(0);
  await expect(page.getByText(/No credentials are collected/)).toBeVisible();
  expect(posts).toEqual([]);
  for (const [method, path] of [
    ["GET", "session"],
    ["POST", "login"],
    ["POST", "logout"],
  ]) {
    const response = await request.fetch("/api/v1/auth/" + path, { method });
    expect(response.status()).toBe(404);
    expect(response.headers()["cache-control"]).toBe("no-store");
    expect(response.headers()["set-cookie"]).toBeUndefined();
  }
});
test("non-Admin denial, session expiry and 503 have distinct fixed messages", async ({
  page,
}) => {
  let status = 403,
    code = "FORBIDDEN";
  await page.route("**/api/v1/auth/session", (r) =>
    r.fulfill({ status, json: { code } }),
  );
  await page.goto("/");
  await expect(
    page.getByText(/Admin access denied \(403 FORBIDDEN\)/),
  ).toBeVisible();
  status = 401;
  code = "SESSION_UNAVAILABLE";
  const response = page.waitForResponse((r) =>
    r.url().endsWith("/api/v1/auth/session"),
  );
  await page.getByRole("button", { name: "Check Admin session" }).click();
  expect((await response).status()).toBe(401);
  await expect(page.getByText(/Your session has expired/)).toBeVisible();
  status = 503;
  code = "AUTH_UNAVAILABLE";
  await page.getByRole("button", { name: "Check Admin session" }).click();
  await expect(
    page.getByText(/Admin authentication unavailable/),
  ).toBeVisible();
  await expect(page.getByText(/No verified Admin role\/MFA/)).toBeVisible();
});
test("unreviewed browser role/MFA claims and stored roles cannot unlock panels", async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem("role", "ADMIN"));
  await page.route("**/api/v1/auth/session", (r) =>
    r.fulfill({
      json: {
        code: "AUTHENTICATED",
        roles: ["ADMIN"],
        audience: "ADMIN",
        mfa: true,
        token: "private-token",
        email: "private@example.test",
      },
    }),
  );
  await page.goto("/services");
  await expect(
    page.getByText(/Admin authentication unavailable/),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Look up assignment" }),
  ).toBeDisabled();
  await expect(page.locator("body")).not.toContainText("private-token");
  await expect(page.locator("body")).not.toContainText("private@example.test");
});
test("successful session status without role/MFA stays locked then disappears on session loss", async ({
  page,
}) => {
  let status = 200,
    code = "AUTHENTICATED";
  await page.route("**/api/v1/auth/session", (r) =>
    r.fulfill({ status, json: { code } }),
  );
  await page.goto("/services");
  await expect(
    page.getByText(/Admin role, separate audience and MFA are unverified/),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Look up assignment" }),
  ).toBeDisabled();
  status = 401;
  code = "SESSION_UNAVAILABLE";
  await page.getByRole("button", { name: "Check Admin session" }).click();
  await expect(page.getByText(/Your session has expired/)).toBeVisible();
  await expect(page.getByText(/Session response received/)).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Look up assignment" }),
  ).toBeDisabled();
});
test("late session response cannot overwrite a later unavailable result", async ({
  page,
}) => {
  let release!: () => void;
  const held = new Promise<void>((r) => {
    release = r;
  });
  let calls = 0;
  await page.route("**/api/v1/auth/session", async (r) => {
    if (++calls === 1) {
      await held;
      await r.fulfill({ json: { code: "AUTHENTICATED" } }).catch(() => {});
    } else await r.fulfill({ status: 503, json: { code: "AUTH_UNAVAILABLE" } });
  });
  await page.goto("/");
  await page.evaluate(() =>
    window.dispatchEvent(
      new StorageEvent("storage", { key: "admin-session-changed" }),
    ),
  );
  await expect(
    page.getByText(/Admin authentication unavailable/),
  ).toBeVisible();
  release();
  await expect(page.getByText(/Session response received/)).toHaveCount(0);
});
test("gated Admin panels show neither fake records nor live switches and remain keyboard-accessible", async ({
  page,
}) => {
  await page.route("**/api/v1/auth/session", (r) =>
    r.fulfill({ json: { code: "AUTHENTICATED" } }),
  );
  for (const path of ["/moderation", "/audit"]) {
    await page.goto(path);
    await expect(
      page.getByRole("button", { name: "Admin actions unavailable" }),
    ).toBeDisabled();
    await expect(page.getByText(/not a confirmed empty/)).toBeVisible();
    await expect(page.getByRole("switch")).toHaveCount(0);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  }
  await page.goto("/login");
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("link", { name: "Skip to content" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#main")).toBeInViewport();
});
test("503 error data is never rendered or logged as Admin record content", async ({
  page,
}) => {
  const logs: string[] = [];
  page.on("console", (msg) => logs.push(msg.text()));
  await page.route("**/api/v1/auth/session", (r) =>
    r.fulfill({
      status: 503,
      json: {
        code: "AUTH_UNAVAILABLE",
        stack: "private-stack",
        cookie: "private-cookie",
        email: "private@example.test",
      },
    }),
  );
  await page.goto("/services");
  await expect(
    page.getByText(/Admin authentication unavailable/),
  ).toBeVisible();
  await expect(page.locator("body")).not.toContainText("private-");
  expect(logs.join()).not.toContain("private-");
  await expect(
    page.getByRole("button", { name: "Look up assignment" }),
  ).toBeDisabled();
});
