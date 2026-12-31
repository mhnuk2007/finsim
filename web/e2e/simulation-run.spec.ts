import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";
import { FakeSimulation } from "../src/test/fakeSimulation";

const CHANGES = { reset: "Reset Simulation", restore: "Restore start" };
const HISTORY = { name: "Payment of another simulation run" };

async function connect(page: Page, server: FakeSimulation) {
  await page.route(/\/(api|actuator)\//, async (route) => {
    const request = route.request();
    const { status, json } = await server.answer(request.method(), request.url(), request.postData());
    await route.fulfill({ status, json });
  });
}

const resolveButton = (page: Page) => page.getByRole("button", { name: "Resolve Transfer" });
const shownPayment = (page: Page) => new URL(page.url()).searchParams.get("tx");

for (const [change, control] of Object.entries(CHANGES)) {
  test(`a ${change} in one browser closes the payment that is open in another`, async ({ page, browser }) => {
    const server = new FakeSimulation();
    const other = await (await browser.newContext()).newPage();
    await connect(page, server);
    await connect(other, server);
    await other.goto("/?mode=live&tab=workbench");
    await other.getByRole("button", { name: /Virtual/ }).click();
    await other.getByLabel("Snapshot name").fill("start");
    await other.getByLabel("Snapshot name").press("Enter");
    await expect(other.getByRole("button", { name: "Restore start" })).toBeEnabled();
    server.pay("tx-1");
    await page.goto("/?mode=live&tab=traces&tx=tx-1");

    await expect(resolveButton(page)).toBeEnabled();
    const release = server.hold(/resolve$/);
    await resolveButton(page).click();
    await expect.poll(() => server.changes).toContain("POST /api/v1/transfers/tx-1/resolve");
    other.on("dialog", (dialog) => void dialog.accept());
    await other.getByRole("button", { name: control }).click();

    for (const each of [page, other]) {
      const notice = each.getByRole("status", { name: "The simulation run changed from run-1 to run-2" });
      await expect(notice).toBeVisible({ timeout: 10_000 });
    }
    await expect.poll(() => shownPayment(page)).toBeNull();
    const late = page.waitForResponse(/resolve$/);
    release();
    await late;
    await expect(page.getByText("0 transfers")).toBeVisible();
    await expect(resolveButton(page)).toHaveCount(0);
    await expect(page.getByText(/COMPLETED/)).toHaveCount(0);

    await page.goto("/?mode=live&tab=traces&tx=tx-1");
    await expect(page.getByRole("status", HISTORY)).toContainText(/run-1.*run-2/);
    await expect(resolveButton(page)).toHaveCount(0);
    await other.context().close();
  });
}

test("a payment of an ended run opens as history, without Resolve", async ({ page }) => {
  const server = new FakeSimulation();
  server.pay("tx-1");
  server.startRun("run-2");
  await connect(page, server);
  await page.goto("/?mode=live&tab=workbench&tx=tx-1");

  await expect(page.getByRole("status", HISTORY)).toContainText(/run-1.*run-2/);
  await expect(resolveButton(page)).toBeDisabled();
  expect(server.changes).toEqual([]);
});
