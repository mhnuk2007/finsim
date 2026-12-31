import { expect, test } from "@playwright/test";

const banks = Array.from({ length: 250 }, (_, index) => {
  const id = `bank-${String(index + 1).padStart(3, "0")}`;
  return {
    id,
    name: `Synthetic Bank ${index + 1}`,
    type: "BANK",
    baseUrl: `http://${id}:9001`,
    capabilities: ["ACCOUNT_DEBIT", "ACCOUNT_CREDIT", "STATUS_QUERY"],
    status: "ACTIVE",
    provenance: "SYNTHETIC",
  };
});
const sandbox = { name: "Sandbox", currencies: ["USD"] };

for (const viewport of [
  { width: 1366, height: 768 },
  { width: 390, height: 844 },
]) {
  test(`finds one of 250 banks by keyboard at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.route(/\/(api|actuator)\//, (route) => route.fulfill({ status: 503, json: {} }));
    await page.route("**/api/v1/networks", (route) =>
      route.fulfill({
        json: [
          {
            ...sandbox,
            id: "sandbox",
            memberIds: banks.map(({ id }) => id),
            scheme: { id: "sandbox-v1", workflow: "wf.transfer.v1" },
            provenance: "SYNTHETIC",
          },
        ],
      }),
    );
    await page.route("**/api/v1/networks/sandbox/directory", (route) =>
      route.fulfill({ json: { ...sandbox, networkId: "sandbox", participants: banks } }),
    );
    await page.route("**/api/v1/institutions", (route) => route.fulfill({ json: banks }));
    await page.route("**/api/v1/faults", (route) => route.fulfill({ json: [] }));
    await page.goto("/?mode=live&tab=workbench");

    const graph = page.getByRole("application", { name: "Network graph" });
    await expect(graph.locator(".react-flow__edge")).toHaveCount(250);
    const box = graph.getByRole("group", { name: "bank-137, Synthetic Bank 137" });
    await expect(box).not.toBeInViewport();

    await page.getByRole("searchbox", { name: "Find a bank" }).fill("bank 137");
    await page.keyboard.press("Enter");
    await expect(box).toBeFocused();
    await expect(box).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Tab");
    const quickFault = page.getByRole("button", { name: "+ Inject TIMEOUT for bank-137" });
    await expect(quickFault).toBeFocused();
    await expect(quickFault).toBeInViewport({ ratio: 1 });
    // The frame of the graph itself must not have been scrolled to bring the box into view.
    expect(await graph.evaluate((element) => [element.scrollLeft, element.scrollTop])).toEqual([0, 0]);

    await page.getByRole("searchbox", { name: "Find a bank" }).fill("bank-20");
    await page.getByRole("search").getByRole("button", { name: /^bank-204/ }).click();
    await expect(graph.getByRole("group", { name: "bank-204, Synthetic Bank 204" })).toBeFocused();
    await expect(graph.getByRole("group", { name: "bank-204, Synthetic Bank 204" })).toBeInViewport({ ratio: 1 });
  });
}
