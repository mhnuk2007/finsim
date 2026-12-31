// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeSimulation } from "@/test/fakeSimulation";
import { renderWithProviders } from "@/test/renderWithProviders";
import { App } from "./App";

vi.mock("@/features/workbench/TopologyCanvas", () => ({
  TopologyCanvas: () => <div data-testid="topology-canvas" />,
}));

const STATUS = "GET /api/v1/simulations/status";
const CHANGED = "The simulation run changed from run-1 to run-2";

let server: FakeSimulation;
let requests: string[];

const wait = (ms = 100) => act(() => vi.advanceTimersByTimeAsync(ms));
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const openTab = (name: string) => fireEvent.click(screen.getAllByRole("button", { name })[0]);
const shownPayment = () => new URLSearchParams(window.location.search).get("tx");
const count = (request: string) => requests.filter((each) => each === request).length;

/** Comes back to the tab, which reads the run at once. */
async function focus() {
  act(() => void window.dispatchEvent(new Event("visibilitychange")));
  await wait();
}

async function open(search: string) {
  window.history.replaceState({}, "", `/?${search}`);
  renderWithProviders(<App />);
  await wait();
}

beforeEach(() => {
  vi.useFakeTimers();
  window.localStorage.clear();
  window.sessionStorage.clear();
  server = new FakeSimulation();
  requests = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    requests.push(`${method} ${new URL(url, "http://localhost").pathname}`);
    const { status, json } = await server.answer(method, url);
    return new Response(JSON.stringify(json), { status });
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  window.history.replaceState({}, "", "/");
});

describe("a Live simulation that another client resets or restores (#565)", () => {
  it.each(["workbench", "traces"])("closes the payment of the run that ended in %s", async (tab) => {
    server.pay("tx-1");
    await open(`tab=${tab}&mode=live&tx=tx-1`);
    expect(button("Resolve Transfer")).toBeEnabled();

    server.startRun("run-2");
    await focus();

    expect(screen.getByRole("status", { name: CHANGED })).toHaveTextContent("tx-1");
    expect(shownPayment()).toBeNull();
    expect(screen.queryByRole("button", { name: "Resolve Transfer" })).not.toBeInTheDocument();
    fireEvent.click(button("Dismiss"));
    expect(screen.queryByRole("status", { name: CHANGED })).not.toBeInTheDocument();
  });

  it("finds the change without a focus, and leaves an unchanged run alone", async () => {
    server.pay("tx-1");
    await open("tab=traces&mode=live&tx=tx-1");
    const lists = count("GET /api/v1/transfers");

    await wait(20_000);
    expect(count(STATUS)).toBe(5);
    expect(count("GET /api/v1/transfers")).toBe(lists);
    await focus();
    expect(count(STATUS)).toBe(6);
    expect(shownPayment()).toBe("tx-1");
    expect(button("Resolve Transfer")).toBeEnabled();
    expect(screen.queryByText(/simulation run changed/)).not.toBeInTheDocument();

    server.startRun("run-2");
    await wait(5_100);
    expect(shownPayment()).toBeNull();
    expect(screen.getByText("0 transfers")).toBeInTheDocument();
  });

  it.each([
    ["success", "workbench"],
    ["failure", "workbench"],
    ["success", "traces"],
    ["failure", "traces"],
  ])("ignores the late %s of a Resolve in %s", async (outcome, tab) => {
    server.pay("tx-1");
    await open(`tab=${tab}&mode=live&tx=tx-1`);
    if (outcome === "failure") server.status = { ...server.status, lifecycleStatus: "FAILED_RESTORE" };
    const release = server.hold(/resolve$/);
    fireEvent.click(button("Resolve Transfer"));
    await wait();

    server.startRun("run-2");
    server.status = { ...server.status, lifecycleStatus: "ACTIVE" };
    await focus();
    release();
    await wait();

    expect(server.changes).toEqual(["POST /api/v1/transfers/tx-1/resolve"]);
    expect(shownPayment()).toBeNull();
    expect(screen.queryByText(/COMPLETED/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Could not resolve|No active run/)).not.toBeInTheDocument();
  });

  it("does not open a payment sent in the run that ended, and drops its captured request", async () => {
    await open("tab=workbench&mode=live");
    const release = server.hold(/^POST .*transfers$/);
    fireEvent.click(button("Send Transfer"));
    await wait();

    server.startRun("run-2");
    await focus();
    release();
    await wait();

    expect(shownPayment()).toBeNull();
    expect(screen.queryByText(/tx-new-1/)).not.toBeInTheDocument();
    expect(button("Test 409 Conflict")).toBeDisabled();
    expect(button("Replay original request")).toBeDisabled();
  });

  it("does not open a payment looked up in the run that ended", async () => {
    server.pay("tx-1");
    await open("tab=traces&mode=live");
    const release = server.hold(/transfers\/tx-1$/);
    fireEvent.click(button(/^tx-1/));
    await wait();

    server.startRun("run-2");
    await focus();
    release();
    await wait();

    expect(shownPayment()).toBeNull();
  });

  it.each([
    ["Fault Rules", /^POST .*faults$/, "Inject Fault Rule", /simulation is busy/],
    ["Workbench", /clock\/advance$/, "+1h", /Virtual clock advanced/],
  ])("announces no late answer in %s", async (tab, request, name, message) => {
    await open("tab=workbench&mode=live");
    openTab(tab);
    await wait();
    if (tab === "Workbench") fireEvent.click(button(/^Virtual/));
    const release = server.hold(request);
    fireEvent.click(button(name));
    await wait();

    server.startRun("run-2");
    await focus();
    release();
    await wait();

    expect(server.changes).toHaveLength(1);
    expect(screen.queryByText(message)).not.toBeInTheDocument();
  });

  it("starts the list of the new run at its first page", async () => {
    for (let i = 1; i <= 30; i += 1) server.pay(`tx-${i}`);
    await open("tab=traces&mode=live");
    fireEvent.click(button("Next"));
    await wait();

    server.startRun("run-2");
    server.pay("tx-of-run-2");
    await focus();

    expect(button(/^tx-of-run-2/)).toBeInTheDocument();
    expect(button("Previous")).toBeDisabled();
  });
});

describe("a payment of another run (#565)", () => {
  it.each(["workbench", "traces"])("opens by its link in %s, named and without Resolve", async (tab) => {
    server.pay("tx-1");
    server.startRun("run-2");
    await open(`tab=${tab}&mode=live&tx=tx-1`);

    expect(screen.getByRole("status", { name: "Payment of another simulation run" })).toHaveTextContent(
      /run-1.*run-2/,
    );
    expect(button("Resolve Transfer")).toBeDisabled();

    // It was opened as history: the end of a third run changes nothing about it.
    server.startRun("run-3");
    await focus();
    expect(shownPayment()).toBe("tx-1");
    expect(screen.getByRole("status", { name: "Payment of another simulation run" })).toHaveTextContent(
      /run-1.*run-3/,
    );
    expect(button("Resolve Transfer")).toBeDisabled();
  });

  it("keeps a payment sent in the new run before the Cockpit knew of it", async () => {
    await open("tab=workbench&mode=live");
    server.startRun("run-2");
    fireEvent.click(button("Send Transfer"));
    await wait();

    expect(shownPayment()).toBe("tx-new-1");
    expect(screen.getByRole("status", { name: CHANGED })).toBeInTheDocument();
    expect(button("Resolve Transfer")).toBeEnabled();
  });
});

describe("a run that is not confirmed (#565)", () => {
  it("says that the run is not known when an older server does not name it", async () => {
    delete server.pay("tx-1").simulationRunId;
    await open("tab=traces&mode=live&tx=tx-1");

    expect(screen.getByText("Run not known")).toBeInTheDocument();
    expect(button("Resolve Transfer")).toBeEnabled();

    server.startRun("run-2");
    await focus();
    expect(shownPayment()).toBeNull();
  });

  it("takes no late status of another server for a change", async () => {
    server.pay("tx-1");
    await open("tab=traces&mode=live");
    const release = server.hold(/simulations\/status$/);
    await focus();
    server.startRun("run-of-server-2");
    fireEvent.click(button(/Configure Live API connection/));
    fireEvent.change(screen.getByLabelText(/Base URL/), { target: { value: "http://server-2:8080" } });
    fireEvent.click(button("Apply"));
    await wait();
    release();
    await wait();
    await focus();

    expect(requests.filter((each) => each === STATUS).length).toBeGreaterThan(2);
    expect(screen.queryByText(/simulation run changed/)).not.toBeInTheDocument();
  });

  it("waits with Resolve while the status is missing, and finds a change behind the gap", async () => {
    server.pay("tx-1");
    await open("tab=traces&mode=live&tx=tx-1");

    server.statusIsDown = true;
    await focus();
    expect(button("Resolve Transfer")).toBeDisabled();
    expect(button("Resolve Transfer")).toHaveAccessibleDescription(/does not say which run is active/);
    expect(shownPayment()).toBe("tx-1");

    server.statusIsDown = false;
    await focus();
    expect(button("Resolve Transfer")).toBeEnabled();

    server.statusIsDown = true;
    await focus();
    server.startRun("run-2");
    server.statusIsDown = false;
    await focus();
    expect(shownPayment()).toBeNull();
    expect(screen.getByRole("status", { name: CHANGED })).toBeInTheDocument();
  });

  it.each([
    [{ lifecycleStatus: "RESTORE_PENDING" as const }, /is changing/],
    [{ lifecycleStatus: "FAILED_RESTORE" as const }, /restore failed/],
    [{ draining: true }, /is changing/],
  ])("waits with Resolve during %o", async (change, reason) => {
    server.pay("tx-1");
    server.status = { ...server.status, ...change };
    await open("tab=workbench&mode=live&tx=tx-1");

    expect(button("Resolve Transfer")).toBeDisabled();
    expect(button("Resolve Transfer")).toHaveAccessibleDescription(reason);
  });

  it("asks nothing in Demo Mode, and does not compare runs across it", async () => {
    await open("tab=workbench&mode=demo");
    await wait(20_000);
    await focus();
    expect(requests).toEqual([]);

    fireEvent.click(button("Live API"));
    await wait();
    fireEvent.click(button("Demo Mode"));
    await wait();
    server.startRun("run-2");
    fireEvent.click(button("Live API"));
    await wait();
    expect(count(STATUS)).toBe(2);
    expect(screen.queryByText(/simulation run changed/)).not.toBeInTheDocument();
  });
});
