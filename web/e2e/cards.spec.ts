import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

const CARDS = "/?tab=cards&mode=demo&network=sandbox";

const press = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();
const hold = (page: Page) => page.getByRole("region", { name: "Hold auth-00001" });
const amounts = (page: Page, group: string | RegExp) =>
  hold(page).getByRole("group", { name: group }).getByRole("definition");
const steps = (page: Page) =>
  page.getByRole("region", { name: "Steps of the hold" }).locator("tbody").getByRole("row");

async function openView(page: Page, name: string) {
  const menu = page.getByRole("button", { name: "Open menu" });
  if (!(await menu.isVisible())) return press(page, name);
  await menu.click();
  await page
    .getByRole("complementary", { name: "Mobile navigation" })
    .getByRole("button", { name, exact: true })
    .click();
}

const VIEWPORTS = [
  { name: "a desktop", width: 1366, height: 768 },
  { name: "a phone", width: 320, height: 640 },
];

for (const { name, width, height } of VIEWPORTS) {
  test(`a visitor on ${name} authorizes, captures a part and voids the rest`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto(CARDS);
    await press(page, "Authorize");
    await expect(amounts(page, "This hold")).toHaveText(["USD 100.00", "USD 0.00", "USD 0.00", "USD 100.00"]);
    await expect(amounts(page, /Cardholder/)).toHaveText(["USD 1,000.00", "USD 100.00", "USD 900.00"]);

    await press(page, "Capture part");
    await expect(hold(page)).toContainText("PARTIALLY_CAPTURED");
    await expect(amounts(page, /Cardholder/)).toHaveText(["USD 960.00", "USD 60.00", "USD 900.00"]);

    await press(page, "Void");
    await expect(hold(page)).toContainText("VOIDED");
    await expect(amounts(page, "This hold")).toHaveText(["USD 100.00", "USD 40.00", "USD 60.00", "USD 0.00"]);
    await expect(amounts(page, /Cardholder/)).toHaveText(["USD 960.00", "USD 0.00", "USD 960.00"]);
    await expect(steps(page)).toHaveCount(3);
    await expect(page.getByRole("button", { name: "Capture part" })).toBeDisabled();

    expect(await hold(page).evaluate((panel) => panel.scrollWidth - panel.clientWidth)).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });

  test(`a visitor on ${name} resolves an UNKNOWN capture, and the hold goes on`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/?tab=faults&mode=demo&network=sandbox");
    await page.getByLabel("Target Institution").selectOption("bank-b");
    await page.getByLabel("Fault Type").selectOption("TIMEOUT");
    await page.getByLabel("Workflow Stage (optional)").selectOption("CREDIT");
    await page.getByLabel("Delivery Behavior").selectOption("RESPONSE_LOST_AFTER_PROCESSING");
    await press(page, "Inject Fault Rule");
    await openView(page, "Cards");
    await press(page, "Authorize");
    await press(page, "Capture part");
    await expect(hold(page).getByRole("status")).toContainText("Capture and void are blocked");
    await expect(page.getByRole("button", { name: "Void", exact: true })).toBeDisabled();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

    await press(page, "Open the capture to resolve it");
    await press(page, "Resolve Transfer");
    await expect(page.getByRole("region", { name: "How UNKNOWN was resolved" })).toBeVisible();
    await openView(page, "Cards");
    await expect(hold(page).getByRole("status")).toHaveCount(0);
    await expect(steps(page).last()).toContainText("Capture of USD 40.00: resolved, COMPLETED");
    await expect(amounts(page, /Cardholder/)).toHaveText(["USD 960.00", "USD 60.00", "USD 900.00"]);

    await press(page, "Capture all");
    await expect(amounts(page, "This hold")).toHaveText(["USD 100.00", "USD 100.00", "USD 0.00", "USD 0.00"]);
  });
}

test("a hold expires on the virtual clock, and a capture opens its trace", async ({ page }) => {
  await page.goto(CARDS);
  await press(page, "Authorize");
  await press(page, "Capture part");
  await press(page, "Advance clock to expiry");
  await expect(hold(page)).toContainText("EXPIRED");
  await expect(steps(page).last()).toContainText("2026-01-01 02:00:00Z");
  await expect(steps(page).last()).toContainText("Expired, released USD 60.00");
  await expect(amounts(page, /Cardholder/)).toHaveText(["USD 960.00", "USD 0.00", "USD 960.00"]);

  await press(page, "Trace of tx-00001");
  await expect(page).toHaveURL(/tab=traces.*tx=tx-00001|tx=tx-00001.*tab=traces/);
  await expect(page.getByText(/Execution Trace \(\d+ events\)/)).toBeVisible();
});
