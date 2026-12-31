import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

const LINK = "/?tab=workbench&mode=demo&network=sandbox&lesson=lost-reply";

const preview = (page: Page) => page.getByRole("region", { name: /Preview: Lost Ack/ });
const lesson = (page: Page) => page.getByRole("region", { name: "Lesson: a lost reply" });
const account = (page: Page, role: string) => lesson(page).getByRole("row", { name: role }).getByRole("cell");

const VIEWPORTS = [
  { name: "a desktop", width: 1366, height: 768 },
  { name: "a phone", width: 320, height: 640 },
];

for (const { name, width, height } of VIEWPORTS) {
  test(`a visitor on ${name} loses a reply, resolves it and replays the request`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto(LINK);
    await expect(preview(page)).toContainText("Sends USD 50.00 from bank-a:ACC-1 to bank-b:ACC-2");
    // The link alone has sent nothing.
    await expect(page).not.toHaveURL(/[?&]tx=/);

    await preview(page).getByRole("button", { name: "Run Preset" }).click();
    const result = lesson(page).getByRole("status");
    await expect(result).toContainText("the payment is UNKNOWN");
    await expect(account(page, "Sender")).toHaveText(["1,000.00", "-50.00", "950.00"]);
    await expect(account(page, "Recipient")).toHaveText(["500.00", "+50.00", "550.00"]);
    await expect(lesson(page)).toContainText("Credit: Not known: no usable answer from bank-b.");

    await lesson(page).getByRole("button", { name: "Resolve the lesson's payment" }).click();
    await expect(result).toContainText("Actual: the same. The recipient was credited once.");
    await expect(lesson(page)).toContainText("Credit: Confirmed by bank-b.");

    await lesson(page).getByRole("button", { name: "Send the same request again" }).click();
    await expect(result).toContainText("answered the second request with the first payment");
    await expect(account(page, "Recipient")).toHaveText(["500.00", "+50.00", "550.00"]);

    expect(await lesson(page).evaluate((panel) => panel.scrollWidth - panel.clientWidth)).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}

test("the lesson runs from the preview to the replay by keyboard", async ({ page }) => {
  await page.goto(LINK);
  const press = async (name: string) => {
    const button = page.getByRole("button", { name });
    await expect(button).toBeEnabled();
    for (let step = 0; step < 6; step++) {
      await page.keyboard.press("Tab");
      if (await button.evaluate((element) => element === document.activeElement)) break;
    }
    await expect(button).toBeFocused();
    await page.keyboard.press("Enter");
  };

  await expect(preview(page)).toBeFocused();
  await press("Run Preset");
  await expect(lesson(page)).toBeFocused();
  await press("Resolve the lesson's payment");
  await expect(lesson(page).getByRole("status")).toContainText("The recipient was credited once.");
  await lesson(page).focus();
  await press("Send the same request again");
  await expect(lesson(page).getByRole("status")).toContainText("answered the second request");
});

test("Cancel leaves the lesson, and a reload does not bring it back", async ({ page }) => {
  await page.goto(LINK);
  await preview(page).getByRole("button", { name: "Cancel" }).click();
  await expect(preview(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Lost Ack After Processing ($50)" })).toBeFocused();
  await expect(page).not.toHaveURL(/lesson|[?&]tx=/);
  await page.reload();
  await expect(page.getByRole("button", { name: "Send Transfer" })).toBeVisible();
  await expect(preview(page)).toHaveCount(0);
});

test("a refused payment is told as such, and a fresh Demo runs the lesson again", async ({ page }) => {
  await page.goto(LINK);
  await page.getByLabel("Amount").fill("980");
  await page.getByRole("button", { name: "Send Transfer" }).click();
  await expect(page).toHaveURL(/[?&]tx=/);

  await preview(page).getByRole("button", { name: "Run Preset" }).click();
  const result = lesson(page).getByRole("status");
  await expect(result).toContainText("the payment ended REJECTED (AM04)");
  await expect(account(page, "Sender")).toHaveText(["20.00", "0.00", "20.00"]);
  await expect(lesson(page).getByRole("button", { name: /Resolve/ })).toHaveCount(0);

  page.once("dialog", (dialog) => dialog.accept());
  await lesson(page).getByRole("button", { name: "Restart in a fresh Demo" }).click();
  await preview(page).getByRole("button", { name: "Run Preset" }).click();
  await expect(result).toContainText("the payment is UNKNOWN");
  await expect(account(page, "Sender")).toHaveText(["1,000.00", "-50.00", "950.00"]);
});
