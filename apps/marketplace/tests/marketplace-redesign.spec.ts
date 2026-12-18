import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
const id = "11111111-1111-4111-8111-111111111111",
  cursor = "22222222-2222-4222-8222-222222222222";
const job = {
  id,
  title: "Authorized test listing",
  description: "Only fields supplied by the reviewed BFF are shown.",
  budgetMinor: 25000,
  state: "OPEN",
  revision: 1,
  publishedAt: "2026-12-18T00:00:00.000Z",
};

for (const width of [1440, 1024, 768, 390, 360])
  test(`redesign responsive and accessible ${width}px`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height: 900 });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("/");
    await page.evaluate(() => document.fonts.ready);
    await expect(page.locator("h1")).toHaveText(
      "Find flexible work.Hire the right people.",
    );
    expect(await page.locator("h1").count()).toBe(1);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    const hero = page.locator(".hero-links");
    for (const name of ["Find Work", "Hire Talent"]) {
      const box = await hero
        .getByRole("link", { name, exact: true })
        .boundingBox();
      expect(box!.y + box!.height).toBeLessThan(900);
    }
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      "content",
      /noindex/,
    );
    expect(
      await page.locator('script[type="application/ld+json"]').count(),
    ).toBe(0);
    await expect(
      page.getByRole("heading", {
        name: "Current listings unavailable",
        exact: true,
      }),
    ).toBeVisible();
    expect(
      (
        await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
          .analyze()
      ).violations,
    ).toEqual([]);
    await page.screenshot({
      path: info.outputPath(`home-${width}.png`),
      fullPage: true,
      animations: "disabled",
    });
    await page.goto("/jobs");
    await expect(
      page.getByRole("heading", {
        name: "Current listings unavailable",
        exact: true,
      }),
    ).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    expect(
      (
        await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
          .analyze()
      ).violations,
    ).toEqual([]);
    await page.screenshot({
      path: info.outputPath(`browse-${width}.png`),
      fullPage: true,
    });
    await page.goto("/login");
    await expect(page.locator("input[type=password]")).toHaveCount(0);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    expect(
      (
        await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
          .analyze()
      ).violations,
    ).toEqual([]);
    await page.screenshot({
      path: info.outputPath(`login-${width}.png`),
      fullPage: true,
    });
    expect(errors).toEqual([]);
  });

test("search uses exact q/after/limit and restores URL with cursor paging and back", async ({
  page,
}) => {
  const paths: string[] = [];
  await page.route("**/api/v1/jobs?*", (route) => {
    const url = new URL(route.request().url());
    paths.push(url.search);
    expect(route.request().method()).toBe("GET");
    expect(route.request().headers().authorization).toBeUndefined();
    expect(
      [...url.searchParams.keys()].every((k) =>
        ["q", "after", "limit"].includes(k),
      ),
    ).toBe(true);
    return route.fulfill({
      json: {
        items: [job],
        nextCursor: url.searchParams.has("after") ? null : cursor,
      },
    });
  });
  await page.goto("/");
  await page
    .getByRole("searchbox", { name: "Search shifts, skills, or roles" })
    .fill("event & retail");
  await page.getByRole("button", { name: "Search opportunities" }).click();
  await expect(page).toHaveURL(/q=event/);
  await expect(page.getByRole("heading", { name: job.title })).toBeVisible();
  await expect(
    page.getByRole("searchbox", { name: "Search current listings" }),
  ).toHaveValue("event & retail");
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(page).toHaveURL(new RegExp("after=" + cursor));
  await expect(page.getByRole("button", { name: "First page" })).toBeVisible();
  await page.reload();
  await expect(page).toHaveURL(new RegExp("after=" + cursor));
  await expect(page.getByRole("button", { name: "First page" })).toBeVisible();
  await page.getByRole("button", { name: "Clear keyword" }).click();
  await expect(page).not.toHaveURL(/after=|q=/);
  await page.goBack();
  await expect(
    page.getByRole("searchbox", { name: "Search current listings" }),
  ).toHaveValue("event & retail");
  expect(paths.some((p) => p.includes("after=" + cursor))).toBe(true);
});

test("stale read cannot replace current search, missing card fields stay unavailable", async ({
  page,
}) => {
  await page.route("**/api/v1/jobs?*", async (route) => {
    const q = new URL(route.request().url()).searchParams.get("q");
    if (q === "old") await new Promise((r) => setTimeout(r, 400));
    try {
      await route.fulfill({
        json: {
          items: [
            { ...job, title: q === "old" ? "Stale result" : "Current result" },
          ],
          nextCursor: null,
        },
      });
    } catch {
      /* client cancellation */
    }
  });
  await page.goto("/jobs?q=old");
  await page
    .getByRole("searchbox", { name: "Search current listings" })
    .fill("new");
  await page
    .locator(".browse-toolbar")
    .getByRole("button", { name: "Search", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Current result" }),
  ).toBeVisible();
  await page.waitForTimeout(500);
  await expect(page.getByRole("heading", { name: "Stale result" })).toHaveCount(
    0,
  );
  await expect(page.getByText("LKR 250.00", { exact: true })).toBeVisible();
  await expect(
    page.getByText(/Location and schedule not supplied/),
  ).toBeVisible();
  expect(await page.getByText(/4\.9|verified publisher/i).count()).toBe(0);
});

test("empty, forbidden, unauthorized, malformed and operational errors remain distinct", async ({
  page,
}) => {
  for (const [status, body, title] of [
    [
      200,
      { items: [], nextCursor: null },
      "No open listings match this search.",
    ],
    [401, { code: "SESSION_INVALID" }, "Sign in required"],
    [403, { code: "FORBIDDEN" }, "Access not permitted"],
    [503, { code: "AUTH_UNAVAILABLE" }, "Current listings unavailable"],
    [
      200,
      { items: [{ ...job, budgetMinor: null }], nextCursor: null },
      "Current listings unavailable",
    ],
  ] as const) {
    await page.route("**/api/v1/jobs?*", (route) =>
      route.fulfill({ status, json: body }),
    );
    await page.goto("/jobs");
    await expect(
      page.getByRole("heading", { name: title, exact: true }),
    ).toBeVisible();
    await expect(page).toHaveURL(/\/jobs$/);
    await page.unroute("**/api/v1/jobs?*");
  }
  await page.goto("/jobs?sort=pay");
  await expect(
    page.getByRole("heading", { name: "Check your search" }),
  ).toBeVisible();
});

test("detail application retains uncertain identity through duplicate click and reload", async ({
  page,
}, info) => {
  let writes = 0;
  await page.route("**/api/v1/jobs/" + id, (route) =>
    route.fulfill({ json: job }),
  );
  await page.route("**/api/v1/client-context", (route) =>
    route.fulfill({ json: { csrfToken: "fixture" } }),
  );
  await page.route("**/api/v1/jobs/" + id + "/applications", async (route) => {
    writes++;
    expect(route.request().postDataJSON()).toEqual({
      message: "A reviewed application",
    });
    expect(route.request().headers()["x-csrf-token"]).toBe("fixture");
    await route.fulfill({
      status: 503,
      json: { code: "AUTH_UNAVAILABLE", recovery: "PENDING" },
    });
  });
  await page.goto("/jobs/" + id);
  await expect(page.locator("h1")).toHaveText(job.title);
  await page.getByLabel("Application message").fill("A reviewed application");
  await page
    .getByRole("button", { name: "Submit application", exact: true })
    .dblclick();
  await expect(
    page.getByRole("button", { name: "Recovery pending" }),
  ).toBeDisabled();
  expect(writes).toBe(1);
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({
    path: info.outputPath("detail.png"),
    fullPage: true,
  });
  await page.reload();
  await page.getByLabel("Application message").fill("A changed application");
  await page
    .getByRole("button", { name: "Submit application", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Recovery pending" }),
  ).toBeDisabled();
  expect(writes).toBe(1);
});

test("menu, tabs, mobile search options and reduced motion work without privilege inference", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const menu = page.locator(".menu-toggle");
  await menu.click();
  await page.keyboard.press("Tab");
  await expect(
    page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("link", { name: "Find Work", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeFocused();
  await expect(menu).toHaveAttribute("aria-expanded", "false");
  await menu.click();
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("link", { name: "How It Works", exact: true })
    .click();
  await expect(menu).toHaveAttribute("aria-expanded", "false");
  await page.getByRole("tab", { name: "For workers" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tabpanel")).toContainText("Review and confirm");
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(
    await page
      .locator(".hero-content")
      .evaluate((el) => getComputedStyle(el).animationName),
  ).toBe("none");
  await page.goto("/jobs");
  await page
    .getByRole("button", { name: "Search options", exact: true })
    .click();
  await expect(page.locator("#search-options")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("button", { name: "Search options", exact: true }),
  ).toBeFocused();
  await expect(page.locator("#search-options")).toBeHidden();
});

test("auth unavailable routes never collect credentials or send false confirmations", async ({
  page,
  request,
}) => {
  const writes: string[] = [];
  page.on("request", (r) => {
    if (r.method() !== "GET") writes.push(r.url());
  });
  for (const route of [
    "/login?returnTo=https://evil.test",
    "/register",
    "/forgot-password",
  ]) {
    await page.goto(route);
    await expect(
      page.locator("input[type=password],input[type=email]"),
    ).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: "Explore opportunities" }),
    ).toHaveAttribute("href", "/jobs");
  }
  expect(writes).toEqual([]);
  expect(
    (
      await request.post("/api/v1/auth/register", {
        data: { email: "fixture@example.test", password: "fixture" },
      })
    ).status(),
  ).toBe(503); // #340 mounts the strict handler; normal authority still denies.
});

test("server content and navigation survive no JavaScript; 200 percent equivalent reflow stays usable", async ({
  browser,
  baseURL,
  page,
  request,
}) => {
  const context = await browser.newContext({
    javaScriptEnabled: false,
    baseURL,
  });
  const plain = await context.newPage();
  try {
    await plain.goto("/");
    await expect(plain.locator("h1")).toBeVisible();
    await expect(
      plain.locator("h2").filter({ hasText: "Find your kind of work." }),
    ).toBeVisible();
    await plain
      .getByRole("searchbox", { name: "Search shifts, skills, or roles" })
      .fill("retail");
    await plain.getByRole("button", { name: "Search opportunities" }).click();
    await expect(plain).toHaveURL(/\/jobs\?q=retail/);
  } finally {
    await context.close();
  }
  // A 720 CSS-pixel viewport exercises 1440px at 200% equivalent layout reflow.
  await page.setViewportSize({ width: 720, height: 900 });
  await page.goto("/");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.goto("/jobs");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  const sitemap = await request.get("/sitemap.xml");
  expect(sitemap.status()).toBe(200);
  expect(await sitemap.text()).not.toContain("<loc>");
  expect(await (await request.get("/robots.txt")).text()).toContain("Allow: /");
});

test("closed listings never expose an application form and detail failures do not imply absence", async ({
  page,
}) => {
  const path = "**/api/v1/jobs/" + id;
  await page.route(path, (r) =>
    r.fulfill({ json: { ...job, state: "CLOSED" } }),
  );
  await page.goto("/jobs/" + id);
  await expect(
    page.getByText("Applications are unavailable for a closed listing."),
  ).toBeVisible();
  await expect(page.getByLabel("Application message")).toHaveCount(0);
  await page.unroute(path);
  await page.route(path, (r) =>
    r.fulfill({ status: 503, json: { code: "AUTH_UNAVAILABLE" } }),
  );
  await page.reload();
  await expect(page.locator("h1")).toHaveText("Listing details unavailable");
  await expect(
    page.getByText(/does not establish whether it exists/),
  ).toBeVisible();
});

test("application confirms only validated backend result; preflight permission denial never dispatches", async ({
  page,
}) => {
  await page.route("**/api/v1/jobs/" + id, (r) => r.fulfill({ json: job }));
  let writes = 0;
  await page.route("**/api/v1/client-context", (r) =>
    r.fulfill({ status: 403, json: { code: "FORBIDDEN" } }),
  );
  await page.route("**/api/v1/jobs/" + id + "/applications", (r) => {
    writes++;
    return r.fulfill({
      json: { id: cursor, jobId: id, state: "SUBMITTED", revision: 1 },
    });
  });
  await page.goto("/jobs/" + id);
  await page.getByLabel("Application message").fill("A real description");
  await page
    .getByRole("button", { name: "Submit application", exact: true })
    .click();
  await expect(
    page.getByText("You do not have permission to apply to this listing."),
  ).toBeVisible();
  expect(writes).toBe(0);
  await expect(page).toHaveURL(new RegExp("/jobs/" + id + "$"));
  await page.unroute("**/api/v1/client-context");
  await page.route("**/api/v1/client-context", (r) =>
    r.fulfill({ json: { csrfToken: "fixture" } }),
  );
  await page
    .getByRole("button", { name: "Submit application", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Application recorded", exact: true }),
  ).toBeDisabled();
  await expect(page.getByText(/Application recorded: SUBMITTED/)).toBeVisible();
  expect(writes).toBe(1);
  await expect(
    page.getByText(/does not confirm an offer or assignment/),
  ).toBeVisible();
});
