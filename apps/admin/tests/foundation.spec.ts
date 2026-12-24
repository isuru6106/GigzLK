import { test, expect } from "@playwright/test";
test("Admin shell discloses disconnected authority and exposes no decision action", async ({
  page,
  request,
}, testInfo) => {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Admin access is disconnected" }),
  ).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("link", { name: "Skip to content" }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await page.getByRole("heading", { level: 1 }).click();
  await page.screenshot({
    path: testInfo.outputPath("admin.png"),
    fullPage: true,
  });
  await page.getByRole("link", { name: "Dispute review", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "No authorised case list loaded" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Decisions unavailable" }),
  ).toBeDisabled();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  const result = await request.get("/api/v1/status");
  expect(result.status()).toBe(503);
  expect(result.headers()["cache-control"]).toBe("no-store");
  expect(result.headers()["set-cookie"]).toBeUndefined();
});
