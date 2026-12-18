import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
const id = "11111111-1111-4111-8111-111111111111";
test("anonymous filters never dispatch; mobile safe feedback preserves the URL", async ({
  page,
}) => {
  let calls = 0;
  await page.route("**/api/v1/jobs?**", (route) => {
    calls++;
    return route.fulfill({ json: { items: [], nextCursor: null } });
  });
  for (const [key, value] of [
    ["minPay", "100"],
    ["maxPay", "200"],
    ["sort", "newest"],
    ["category", "events"],
    ["location", "Colombo"],
    ["shiftType", "night"],
  ]) {
    await page.goto(`/jobs?${key}=${value}`);
    await expect(
      page.getByRole("heading", { name: "Check your search" }),
    ).toBeVisible();
    await expect(
      page.getByText(/No (anonymous )?search was sent/),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Retry safe read" }),
    ).toHaveCount(0);
    expect(page.url()).toContain(`${key}=${value}`);
  }
  expect(calls).toBe(0);
});
test("protected exact sorts and budgets retain BFF names; canonical selectors send exact catalogue values", async ({
  page,
}) => {
  const urls: string[] = [];
  await page.route("**/api/v1/jobs?**", (route) => {
    urls.push(route.request().url());
    return route.fulfill({ json: { items: [], nextCursor: null } });
  });
  await page.goto("/services#protected-search");
  const form = page.locator("#protected-search");
  await form.getByLabel("Minimum budget", { exact: false }).fill("100");
  await form.getByLabel("Maximum budget", { exact: false }).fill("500");
  for (const sort of [
    "id_asc",
    "id_desc",
    "pay_asc",
    "pay_desc",
    "newest",
    "oldest",
  ]) {
    await form.getByLabel("Protected sort").selectOption(sort);
    await form
      .getByRole("button", { name: "Search protected listings", exact: true })
      .click();
    await expect(
      form.getByText("No open listings match this protected search."),
    ).toBeVisible();
    const url = new URL(urls.at(-1)!);
    expect(url.pathname).toBe("/api/v1/jobs");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      minPay: "100",
      maxPay: "500",
      sort,
      limit: "20",
    });
  }
  await form.getByLabel('Category', {exact:true}).selectOption('EVENTS');
  await form.getByLabel('Location (district)', {exact:true}).selectOption('LK-11');
  await form.getByLabel('Shift type', {exact:true}).selectOption('NIGHT');
  await form.getByRole('button', {name:'Search protected listings',exact:true}).click();
  await expect(form.getByText('No open listings match this protected search.')).toBeVisible();
  expect(Object.fromEntries(new URL(urls.at(-1)!).searchParams)).toEqual({minPay:'100',maxPay:'500',sort:'oldest',category:'EVENTS',location:'LK-11',shiftType:'NIGHT',limit:'20'});
  expect(urls).toHaveLength(7);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect((await new AxeBuilder({page}).withTags(["wcag2a","wcag2aa","wcag21aa"]).analyze()).violations).toEqual([]);
});
for (const [status, text] of [
  [401, "Sign in required."],
  [403, "Access not permitted."],
  [503, "Protected search unavailable (503)"],
] as const)
  test(`protected ${status} preserves authority vs outage distinction`, async ({
    page,
  }) => {
    let calls = 0;
    await page.route("**/api/v1/jobs?**", (route) => {
      calls++;
      return route.fulfill({ status, json: { code: "fixture" } });
    });
    await page.goto("/services");
    const form = page.locator("#protected-search");
    await form
      .getByRole("button", { name: "Search protected listings", exact: true })
      .click();
    await expect(form.getByRole("status")).toContainText(text);
    expect(calls).toBe(1);
    expect(new URL(page.url()).pathname).toBe("/services");
  });
test("HTTP history refresh and duplicate send preserve accessible null tombstone and identity", async ({
  page,
}, info) => {
  const message = {
    sequence: "1",
    senderId: "worker",
    text: null,
    deleted: true,
    createdAt: "2026-12-18T00:00:00.000Z",
  };
  let calls = 0;
  let changedIdentity = false;
  await page.route(`**/api/v1/chat/conversations/${id}/messages*`, (route) => {
    calls++;
    const stale = { ...message, senderId: changedIdentity ? 'conflicting-sender' : message.senderId, text: "DO NOT RESURRECT", deleted: undefined };
    return route.fulfill({
      json:
        route.request().method() === "POST"
          ? stale
          : [calls === 1 ? message : stale],
    });
  });
  await page.route("**/api/v1/client-context", (route) =>
    route.fulfill({ json: { csrfToken: "synthetic" } }),
  );
  await page.goto("/services");
  await page.getByLabel("Action", { exact: true }).selectOption("chat.history");
  await page.getByLabel("Conversation ID", { exact: true }).fill(id);
  for (let i = 0; i < 2; i++) {
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(
      page.getByText("Message unavailable", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("DO NOT RESURRECT", { exact: true }),
    ).toHaveCount(0);
    await expect(
      page.locator("time").filter({ hasText: message.createdAt }),
    ).toHaveCount(1);
  }
  await page.getByLabel("Action", { exact: true }).selectOption("chat.send");
  await page.getByLabel("Conversation ID", { exact: true }).fill(id);
  await page
    .getByLabel("Message", { exact: true })
    .fill("A fresh synthetic request");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(
    page.getByText("Message unavailable", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("DO NOT RESURRECT", { exact: true })).toHaveCount(
    0,
  );
  await page.evaluate(() => window.scrollTo(0,0));
  await page.screenshot({path:info.outputPath('chat-tombstone.png'),fullPage:true});
  changedIdentity = true;
  await page.getByRole('button', {name:'Continue',exact:true}).click();
  await expect(page.getByRole('button', {name:'Recovery pending',exact:true})).toBeDisabled();
  await expect(page.getByText('DO NOT RESURRECT', {exact:true})).toHaveCount(0);
});
