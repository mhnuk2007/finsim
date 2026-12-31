// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";
import type { SimulationStatus } from "@/api/types";
import { demoEngine, getDemoAccounts, getDemoSession, listDemoTransfers, resetDemoEngine } from "@/mocks/demoEngine";
import { FakeSimulation } from "@/test/fakeSimulation";
import { renderWithProviders } from "@/test/renderWithProviders";
import { App } from "./App";

vi.mock("@/features/workbench/TopologyCanvas", () => ({
  TopologyCanvas: () => <div data-testid="topology-canvas" />,
}));

const SAVE = "POST /api/v1/simulations/snapshots";
const RESTORE = "POST /api/v1/simulations/snapshots/snap-1/restore";
const RESET = "POST /api/v1/simulations/reset";

/** The servers by the start of their address. */
let servers: Record<string, FakeSimulation>;
let server: FakeSimulation;
let isLost: (request: string) => boolean;
/** What something in front of the server answers in its place, after the server got the request. */
let gateway: Record<string, { status: number; json: unknown }>;
let confirm: MockInstance<typeof window.confirm>;

const wait = (ms = 200) => act(() => vi.advanceTimersByTimeAsync(ms));
const panel = () => within(screen.getByRole("dialog", { name: "Virtual Clock Controls" }));
const button = (name: string | RegExp) => panel().getByRole("button", { name });
const shownPayment = () => new URLSearchParams(window.location.search).get("tx");
const runChanged = (from: number, to: number) =>
  screen.queryByRole("status", { name: `The simulation run changed from run-${from} to run-${to}` });

async function click(name: string | RegExp) {
  fireEvent.click(button(name));
  await wait();
}

async function save(name: string) {
  fireEvent.change(panel().getByLabelText("Snapshot name"), { target: { value: name } });
  await click("Save Snapshot");
}

async function openPanel() {
  if (!screen.queryByRole("dialog", { name: "Virtual Clock Controls" })) {
    fireEvent.click(screen.getByRole("button", { name: /^Virtual/ }));
  }
  await wait();
}

async function open(search: string) {
  window.history.replaceState({}, "", `/?${search}`);
  renderWithProviders(<App />);
  await wait(500);
  await openPanel();
}

async function connect(url: string) {
  fireEvent.click(screen.getByRole("button", { name: /Configure Live API connection/ }));
  fireEvent.change(screen.getByLabelText(/Base URL/), { target: { value: url } });
  fireEvent.click(screen.getByRole("button", { name: "Apply" }));
  await wait();
  await openPanel();
}

beforeEach(() => {
  vi.useFakeTimers();
  resetDemoEngine();
  window.localStorage.clear();
  window.sessionStorage.clear();
  server = new FakeSimulation();
  servers = {};
  isLost = () => false;
  gateway = {};
  confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const { origin, pathname } = new URL(url, "http://localhost");
    const answer = await (servers[origin] ?? server).answer(method, url, init?.body as string);
    const request = `${method} ${pathname}`;
    if (isLost(request)) throw new TypeError("Failed to fetch");
    const { status, json } = gateway[request] ?? answer;
    return new Response(JSON.stringify(json), { status });
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
  resetDemoEngine();
  window.history.replaceState({}, "", "/");
});

describe("the snapshot and reset controls of a Live simulation (#210)", () => {
  it("save a snapshot by name and restore it into a new run, which closes the open payment", async () => {
    await open("tab=workbench&mode=live");
    expect(button("Save Snapshot")).toBeDisabled();
    await save(" before the payment ");
    expect(server.snapshots).toMatchObject([{ name: "before the payment" }]);
    expect(panel().getByLabelText("Snapshot name")).toHaveValue("");

    server.pay("tx-1");
    fireEvent.click(screen.getAllByRole("button", { name: "Traces" })[0]);
    await wait();
    fireEvent.click(screen.getByRole("button", { name: /^tx-1/ }));
    await wait();
    expect(shownPayment()).toBe("tx-1");
    await openPanel();
    await click("Restore before the payment");

    expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/Every client of this server/));
    expect(server.changes).toEqual([SAVE, RESTORE]);
    expect(runChanged(1, 2)).toHaveTextContent("tx-1");
    expect(shownPayment()).toBeNull();
    expect(screen.getByText("0 transfers")).toBeInTheDocument();
    expect(button("Restore before the payment")).toBeEnabled();
  });

  it.each([
    ["Reset Simulation", RESET],
    ["Restore start", RESTORE],
  ])("send nothing when %s is not confirmed", async (name, request) => {
    await open("tab=workbench&mode=live");
    await save("start");
    confirm.mockReturnValueOnce(false);
    await click(name);
    expect(server.changes).toEqual([SAVE]);
    await click(name);
    expect(server.changes).toEqual([SAVE, request]);
  });

  it("follow the run that the answer names, whatever a status from before it says", async () => {
    await open("tab=traces&mode=live");
    const releaseStatus = server.hold(/simulations\/status$/);
    await wait(5_000);
    await click("Reset Simulation");
    expect(runChanged(1, 2)).toBeInTheDocument();
    releaseStatus();
    await wait();
    expect(runChanged(1, 2)).toBeInTheDocument();
  });

  it("keep a newer run that was seen before the answer to a reset came", async () => {
    await open("tab=traces&mode=live");
    const releaseReset = server.hold(/reset$/);
    await click("Reset Simulation");
    server.startRun("run-3");
    await wait(5_100);
    expect(runChanged(1, 3)).toBeInTheDocument();

    server.hold(/simulations\/status$/);
    releaseReset();
    await wait();
    expect(runChanged(1, 3)).toBeInTheDocument();
  });

  it("send one request at a time", async () => {
    await open("tab=workbench&mode=live");
    await save("start");
    const release = server.hold(/reset$/);
    await click("Reset Simulation");
    for (const name of ["Reset Simulation", "Restore start", "Save Snapshot", "+1h"]) {
      expect(button(name)).toBeDisabled();
    }
    release();
    await wait();
    expect(button("Reset Simulation")).toBeEnabled();
    expect(button("+1h")).toBeEnabled();
  });

  it("show why the server refused, and keep the run and its payment", async () => {
    server.pay("tx-1");
    await open("tab=traces&mode=live&tx=tx-1");
    await save("too early");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Could not save the snapshot: Resolve 1 unsettled transfer(s)",
    );
    expect(panel().getByLabelText("Snapshot name")).toHaveValue("too early");
    expect(shownPayment()).toBe("tx-1");
    expect(runChanged(1, 2)).not.toBeInTheDocument();
  });

  it("do not call a reset without an answer failed, and show the run it started", async () => {
    await open("tab=workbench&mode=live");
    isLost = (request) => request === RESET;
    await click("Reset Simulation");
    expect(screen.getByRole("alert")).toHaveTextContent(/It may have been applied/);
    expect(runChanged(1, 2)).toBeInTheDocument();
  });

  it.each([
    ["Reset Simulation", RESET, "a gateway that gave up", { status: 504, json: "Gateway Timeout" }],
    ["Reset Simulation", RESET, "a gateway with a code of its own", { status: 502, json: { code: "UPSTREAM", message: "Bad" } }],
    ["Reset Simulation", RESET, "a page in place of the answer", { status: 200, json: "<html>" }],
    ["Restore start", RESTORE, "a gateway that gave up", { status: 504, json: "Gateway Timeout" }],
    ["Restore start", RESTORE, "an answer without the new run", { status: 200, json: {} }],
  ])("do not call %s (%s) failed after %s, and send it once", async (name, request, _what, answer) => {
    await open("tab=workbench&mode=live");
    await save("start");
    gateway = { [request]: answer };
    await click(name);
    expect(screen.getByRole("alert")).toHaveTextContent(/It may have been applied/);
    expect(screen.getByRole("alert")).not.toHaveTextContent(/Could not/);
    expect(runChanged(1, 2)).toBeInTheDocument();
    await wait(15_100);
    expect(server.changes).toEqual([SAVE, request]);
  });

  it("lock together with the clock when the server disabled them", async () => {
    await open("tab=workbench&mode=live");
    await save("start");
    server.controlEnabled = false;
    await click("Restore start");

    expect(screen.getByRole("alert")).toHaveTextContent(/control is disabled in this environment/);
    for (const name of ["Reset Simulation", "Restore start", "Save Snapshot", "+1h"]) {
      expect(button(name)).toBeDisabled();
    }
    server.controlEnabled = true;
    await wait(15_100);
    expect(button("Reset Simulation")).toBeEnabled();
    expect(server.changes).toEqual([SAVE, RESTORE]);
    expect(runChanged(1, 2)).not.toBeInTheDocument();
  });

  it.each<[string, Partial<SimulationStatus>, boolean, RegExp]>([
    ["a failed restore", { lifecycleStatus: "FAILED_RESTORE" }, true, /needs a reset/],
    ["a change that broke off", { lifecycleStatus: "RESTORE_PENDING" }, true, /is changing/],
    ["a change that still runs", { draining: true }, false, /is changing/],
  ])("offer the reset alone after %s, unless it has to wait", async (_what, status, canReset, reason) => {
    await open("tab=workbench&mode=live");
    await save("start");
    server.status = { ...server.status, ...status };
    await wait(5_100);

    expect(panel().getByText(reason)).toBeInTheDocument();
    const changes = ["Restore start", "+15m", "+1h", "+24h", "Advance"];
    for (const name of changes) expect(button(name)).toBeDisabled();
    expect(panel().getByLabelText(/advanceBy/)).toBeDisabled();
    expect(panel().getAllByText("2026-01-01T00:00:00Z")).toHaveLength(2);
    if (!canReset) {
      expect(button("Reset Simulation")).toBeDisabled();
      return;
    }
    await click("Reset Simulation");
    for (const name of changes) expect(button(name)).toBeEnabled();
    expect(panel().queryByText(reason)).not.toBeInTheDocument();
  });

  it("lock while the server does not say which run is active", async () => {
    await open("tab=workbench&mode=live");
    server.statusIsDown = true;
    await wait(5_100);
    expect(button("Reset Simulation")).toBeDisabled();
    expect(button("+1h")).toBeEnabled();
  });

  it("offer no snapshot of an earlier boot", async () => {
    await open("tab=workbench&mode=live");
    await save("old");
    server.status = { ...server.status, bootId: "boot-2", activeRunId: "run-2" };
    await wait(5_100);
    await save("new");

    expect(button("Restore old")).toBeDisabled();
    expect(panel().getByText("Ended when the server restarted")).toBeInTheDocument();
    expect(button("Restore new")).toBeEnabled();
  });

  it("restore a snapshot of another tab by its ID, or show why the server refuses", async () => {
    const snapshot = { name: "elsewhere", sourceRunId: "run-1", virtualTimestamp: "2026-01-01T00:00:00Z" };
    server.snapshots.push(
      { ...snapshot, snapshotId: "snap-1", bootId: "boot-0" },
      { ...snapshot, snapshotId: "snap-2", bootId: "boot-1" },
    );
    await open("tab=workbench&mode=live");
    const restoreById = async (snapshotId: string) => {
      fireEvent.change(panel().getByLabelText("Snapshot ID"), { target: { value: snapshotId } });
      await click("Restore by ID");
    };
    expect(button("Restore by ID")).toBeDisabled();
    await restoreById("snap-9");
    expect(screen.getByRole("alert")).toHaveTextContent('Could not restore "snap-9": No snapshot snap-9');
    await restoreById("snap-1");
    expect(screen.getByRole("alert")).toHaveTextContent(/of an earlier boot/);
    expect(runChanged(1, 2)).not.toBeInTheDocument();

    await restoreById(" snap-2 ");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(runChanged(1, 2)).toBeInTheDocument();
    expect(panel().getByLabelText("Snapshot ID")).toHaveValue("");
  });

  it("lead from a restore that broke off to the reset", async () => {
    await open("tab=workbench&mode=live");
    await save("start");
    expect(panel().getByText("snap-1")).toBeInTheDocument();
    server.restoreFails = true;
    await click("Restore start");
    expect(screen.getByRole("alert")).toHaveTextContent("The restore broke off");
    expect(panel().getByText(/needs a reset/)).toBeInTheDocument();
    expect(button("Restore start")).toBeDisabled();

    await click("Reset Simulation");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(runChanged(1, 2)).toBeInTheDocument();
    expect(button("Restore start")).toBeEnabled();
  });

  it("list the snapshots of the connected server only, also one that was saved late", async () => {
    servers["http://server-2:8080"] = new FakeSimulation();
    await open("tab=workbench&mode=live");
    const release = server.hold(/snapshots$/);
    await save("of the first");

    await connect("http://server-2:8080");
    expect(button("Reset Simulation")).toBeEnabled();
    release();
    await wait();
    expect(screen.queryByText(/Saved snapshot/)).not.toBeInTheDocument();
    expect(panel().queryByText("of the first")).not.toBeInTheDocument();

    await connect("");
    expect(button("Restore of the first")).toBeEnabled();
  });
});

describe("the inputs for a snapshot (#210)", () => {
  it("belong to their server, also when a late answer of it empties them", async () => {
    servers["http://server-2:8080"] = new FakeSimulation();
    server.snapshots.push({
      snapshotId: "snap-1",
      name: "elsewhere",
      sourceRunId: "run-1",
      bootId: "boot-1",
      virtualTimestamp: "2026-01-01T00:00:00Z",
    });
    const inputs = () => ["Snapshot name", "Snapshot ID"].map((label) => panel().getByLabelText(label));
    const type = (value: string) => inputs().forEach((input) => fireEvent.change(input, { target: { value } }));
    const expectValue = (value: string) => inputs().forEach((input) => expect(input).toHaveValue(value));

    await open("tab=workbench&mode=live");
    type("snap-1");
    const releaseSave = server.hold(/snapshots$/);
    await click("Save Snapshot");
    await connect("http://server-2:8080");
    expectValue("");
    type("snap-1");
    releaseSave();
    await wait();
    expectValue("snap-1");

    await connect("");
    expect(inputs()[0]).toHaveValue("");
    expect(inputs()[1]).toHaveValue("snap-1");
    const releaseRestore = server.hold(/restore$/);
    await click("Restore by ID");
    await connect("http://server-2:8080");
    releaseRestore();
    await wait();
    expectValue("snap-1");
  });
});

describe("the snapshot and reset controls in Demo Mode (#210)", () => {
  const sourceBalance = () => getDemoAccounts()["bank-a:ACC-1"].balance;
  const send = async () => {
    fireEvent.click(screen.getByRole("button", { name: "Generate new idempotency key" }));
    fireEvent.click(screen.getByRole("button", { name: "Send Transfer" }));
    await wait(1_000);
  };

  it("restore the saved balances, rules and clock into a new session without its payments", async () => {
    await open("tab=workbench&mode=demo");
    await send();
    demoEngine.addFault({ target: "bank-b", type: "TIMEOUT", times: 2 });
    await openPanel();
    await save("one payment");
    const saved = { session: getDemoSession(), clock: demoEngine.getClock() };

    demoEngine.clearFaults();
    await click("+24h");
    await send();
    expect(sourceBalance()).toBe("800.00");
    await openPanel();
    await click("Restore one payment");

    expect(sourceBalance()).toBe("900.00");
    expect(demoEngine.listFaults()).toMatchObject([{ target: "bank-b", times: 2 }]);
    expect(demoEngine.getClock()).toEqual(saved.clock);
    expect(getDemoSession()).not.toBe(saved.session);
    expect(listDemoTransfers()).toEqual([]);
    expect(shownPayment()).toBeNull();
    expect(screen.queryByText(/DEMO_RESET/)).not.toBeInTheDocument();
    expect(server.changes).toEqual([]);
  });

  it("drop a payment that was queued before the restore, without an error in the new session", async () => {
    await open("tab=workbench&mode=demo");
    await save("start");
    fireEvent.click(button("Restore start"));
    await wait(45);
    fireEvent.click(screen.getByRole("button", { name: "Send Transfer" }));
    await wait(1_000);

    expect(sourceBalance()).toBe("1000.00");
    expect(shownPayment()).toBeNull();
    expect(screen.queryByText(/DEMO_RESET|before this change ran/)).not.toBeInTheDocument();
  });

  it("leave the open Live payment alone when a restore ends after the switch to Live", async () => {
    server.pay("tx-1");
    await open("tab=traces&mode=demo");
    await save("start");
    const session = getDemoSession();
    fireEvent.click(button("Restore start"));
    await wait(10);
    fireEvent.click(screen.getByRole("button", { name: "Live API" }));
    await wait(40);
    fireEvent.click(screen.getByRole("button", { name: /^tx-1/ }));
    await wait(10);
    expect(shownPayment()).toBe("tx-1");
    expect(getDemoSession()).toBe(session);

    await wait();
    expect(getDemoSession()).not.toBe(session);
    expect(shownPayment()).toBe("tx-1");
  });

  it("restore a snapshot from before a reset", async () => {
    await open("tab=workbench&mode=demo");
    await send();
    await openPanel();
    await save("one payment");
    await click("Reset Simulation");
    expect(sourceBalance()).toBe("1000.00");
    await openPanel();
    await click("Restore one payment");
    expect(sourceBalance()).toBe("900.00");
  });
});
