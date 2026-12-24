import { test, expect } from "@playwright/test";
const id = "11111111-1111-4111-8111-111111111111";
test("Admin read contracts remain locked while the unconfigured BFF denies disclosure", async ({
  page,
  request,
}) => {
  await page.goto("/services");
  await expect(
    page.getByLabel("Assignment ID", { exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Look up assignment" }),
  ).toBeDisabled();
  await expect(page.getByText(/lookup locked/)).toBeVisible();
  const response = await request.get("/api/v1/contracts/assignments/" + id);
  expect(response.status()).toBe(503);
  expect(response.headers()["set-cookie"]).toBeUndefined();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
test("bare session confirmation never authorizes even an available dispute fixture", async ({
  page,
}) => {
  let reads = 0;
  await page.route("**/api/v1/auth/session", (r) =>
    r.fulfill({ json: { code: "AUTHENTICATED" } }),
  );
  await page.route("**/api/v1/disputes/" + id, (r) => {
    reads++;
    return r.fulfill({
      json: { id, state: "OPEN", revision: "9007199254740993" },
    });
  });
  await page.goto("/services");
  await expect(
    page.getByText(/Admin role, separate audience and MFA are unverified/),
  ).toBeVisible();
  await page.getByLabel("Record type").selectOption("disputes.read");
  await expect(page.getByLabel("Case ID", { exact: true })).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Look up dispute" }),
  ).toBeDisabled();
  expect(reads).toBe(0);
  await expect(page.locator("body")).not.toContainText("9007199254740993");
});
test("Admin history inventory is distinct from an empty history or operational success", async ({
  page,
}) => {
  await page.goto("/services");
  await page.getByLabel("Record type").selectOption("disputes.history");
  await expect(
    page.getByText("GET /api/v1/disputes/:id/history", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(/not an empty-result confirmation/),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Look up dispute" }),
  ).toBeDisabled();
});
