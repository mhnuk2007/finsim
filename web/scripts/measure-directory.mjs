/**
 * Measures the Workbench of a built Cockpit with many banks. Usage, from web/:
 *
 *   npm run build && node scripts/measure-directory.mjs [--dist DIR] [--banks 2,25,100,250] [--repeat 5] [--slowdown 1]
 *
 * It answers the Live API itself, so no backend is needed. Each line has the medians of all
 * repetitions; `ms` counts until the frame after the step. Set CHROMIUM_PATH to use a browser
 * that Playwright did not install.
 */
import { parseArgs } from "node:util";
import { chromium, expect } from "@playwright/test";
import { preview } from "vite";

const { values: options } = parseArgs({
  options: {
    dist: { type: "string", default: "dist" },
    banks: { type: "string", default: "2,25,100,250" },
    repeat: { type: "string", default: "5" },
    slowdown: { type: "string", default: "1" },
  },
});

const FIELDS = ["ms", "longTaskMs", "commits", "bankRenders"];

function median(values) {
  return [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
}

function makeBanks(count) {
  return Array.from({ length: count }, (_, index) => {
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
}

async function answerApi(page, banks) {
  let faults = [];
  const network = { name: "Sandbox", currencies: ["USD"] };
  const answers = {
    "/api/v1/networks": () => [
      {
        ...network,
        id: "sandbox",
        memberIds: banks.map(({ id }) => id),
        scheme: { id: "sandbox-v1", workflow: "wf.transfer.v1" },
        provenance: "SYNTHETIC",
      },
    ],
    "/api/v1/networks/sandbox/directory": () => ({ ...network, networkId: "sandbox", participants: banks }),
    "/api/v1/institutions": () => banks,
    "/api/v1/faults": () => faults,
    "/actuator/health": () => ({ status: "UP" }),
  };
  await page.route(/\/(api|actuator)\//, (route) => {
    const { pathname } = new URL(route.request().url());
    if (route.request().method() === "POST" && pathname === "/api/v1/faults") {
      const rule = { ...route.request().postDataJSON(), faultId: crypto.randomUUID() };
      faults = [...faults, rule];
      return route.fulfill({ status: 201, json: rule });
    }
    if (route.request().method() === "DELETE") {
      faults = faults.filter(({ faultId }) => !pathname.endsWith(`/${faultId}`));
      return route.fulfill({ status: 204 });
    }
    const answer = answers[pathname];
    return answer ? route.fulfill({ json: answer() }) : route.fulfill({ status: 503, json: {} });
  });
}

/** Runs in the page before the app: React reports each commit to the hook of its developer tools. */
function countWork() {
  const work = { commits: 0, bankRenders: 0, longTaskMs: 0 };
  window.finsimWork = work;
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) work.longTaskMs += entry.duration;
  }).observe({ type: "longtask", buffered: true });
  const visit = (first) => {
    for (let fiber = first; fiber; fiber = fiber.sibling) {
      const before = fiber.alternate;
      const isBank = typeof fiber.type === "function" && fiber.memoizedProps?.data?.institution;
      // Flag 1: the component ran in this commit.
      if (isBank && fiber.flags & 1 && fiber.memoizedProps !== before?.memoizedProps) work.bankRenders += 1;
      if (!before || fiber.child !== before.child) visit(fiber.child);
    }
  };
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true,
    inject: () => 1,
    onCommitFiberUnmount() {},
    onPostCommitFiberRoot() {},
    onCommitFiberRoot(_id, root) {
      work.commits += 1;
      visit(root.current.child);
    },
  };
}

async function measureOnce(browser, origin, count) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 940 }, reducedMotion: "reduce" });
  const results = {};
  const banks = makeBanks(count);
  const last = banks[count - 1];
  await answerApi(page, banks);
  await page.addInitScript(countWork);
  const devtools = await page.context().newCDPSession(page);
  await devtools.send("Emulation.setCPUThrottlingRate", { rate: Number(options.slowdown) });

  /** `act` does the step `times` times; the result is for one. */
  const step = async (name, act, times = 1) => {
    const start = await page.evaluate(() => {
      Object.assign(window.finsimWork, { commits: 0, bankRenders: 0, longTaskMs: 0 });
      return performance.now();
    });
    await act();
    const ms = await page.evaluate(
      (from) =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve(performance.now() - from))),
        ),
      start,
    );
    // Long tasks are reported a little later.
    await page.waitForTimeout(60);
    const work = await page.evaluate(() => window.finsimWork);
    results[name] = Object.fromEntries(
      Object.entries({ ms, ...work }).map(([field, value]) => [field, value / times]),
    );
  };

  const start = Date.now();
  await page.goto(`${origin}/?mode=live&tab=workbench`);
  await page.waitForFunction(
    (wanted) =>
      document.querySelectorAll(".react-flow__node-bank").length === wanted &&
      document.querySelectorAll(".react-flow__edge").length === wanted,
    count,
    { polling: "raf" },
  );
  const loaded = Date.now() - start;
  await page.waitForTimeout(400);
  results.load = { ms: loaded, ...(await page.evaluate(() => window.finsimWork)) };

  await page.locator("#tx-reference").focus();
  await step("one key in the form", () => page.keyboard.type("abcdefgh"), 8);
  await step("choose a bank", () => page.locator("#tx-to-inst").selectOption(last.id));
  const search = page.getByRole("searchbox", { name: "Find a bank" });
  if (await search.count()) {
    await step("one key in the search", () => search.pressSequentially(last.id), last.id.length);
    await step("show the match", async () => {
      await search.press("Enter");
      await page.waitForFunction((id) => document.activeElement?.dataset.institutionId === id, last.id);
    });
  }
  const graph = await page.locator(".react-flow").boundingBox();
  // Between the two columns, where no button is.
  const [x, y] = [graph.x + graph.width / 2, graph.y + graph.height - 20];
  if (count > 2) {
    await page.mouse.move(x, y);
    await step(
      "one move of a pan",
      async () => {
        await page.mouse.down();
        for (let move = 1; move <= 10; move += 1) await page.mouse.move(x + move * 6, y - move * 10);
        await page.mouse.up();
      },
      10,
    );
  }
  await step("add a fault", async () => {
    await page.getByLabel(`+ Inject TIMEOUT for ${last.id}`).dispatchEvent("click");
    await page.getByLabel(`Clear TIMEOUT for ${last.id}`).waitFor({ state: "attached" });
  });

  // The heap after the same steps again and again shows whether they keep something.
  const heap = async () => {
    await devtools.send("HeapProfiler.collectGarbage");
    return (await devtools.send("Runtime.getHeapUsage")).usedSize / 1024 / 1024;
  };
  results.heapMiB = await heap();
  for (let round = 0; round < 10; round += 1) {
    const { id } = banks[round % count];
    await page.locator("#tx-reference").fill(`round-${round}`);
    if (await search.count()) {
      await search.fill(id);
      await search.press("Enter");
    }
    const quickFault = page.getByLabel(new RegExp(`TIMEOUT for ${id}$`));
    const label = await quickFault.getAttribute("aria-label");
    await quickFault.dispatchEvent("click");
    await expect(quickFault).not.toHaveAttribute("aria-label", label);
  }
  results.heapAfterMiB = await heap();
  results.elements = await page.locator("*").count();
  await page.close();
  return results;
}

const server = await preview({
  build: { outDir: options.dist },
  preview: { host: "127.0.0.1", port: 4174, strictPort: false },
  logLevel: "error",
});
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  const origin = server.resolvedUrls.local[0].replace(/\/$/, "");
  console.log(["banks", "step", ...FIELDS].join("\t"));
  for (const count of options.banks.split(",").map(Number)) {
    const runs = [];
    for (let run = 0; run < Number(options.repeat); run += 1) runs.push(await measureOnce(browser, origin, count));
    for (const [name, first] of Object.entries(runs[0])) {
      const values =
        typeof first === "number"
          ? [median(runs.map((run) => run[name])).toFixed(1)]
          : FIELDS.map((field) => median(runs.map((run) => run[name][field])).toFixed(1));
      console.log([count, name, ...values].join("\t"));
    }
  }
} finally {
  await browser.close();
  await server.close();
}
