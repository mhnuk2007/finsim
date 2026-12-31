// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeSimulation } from "@/test/fakeSimulation";
import { renderWithProviders } from "@/test/renderWithProviders";
import { App } from "./App";

vi.mock("@/features/workbench/TopologyCanvas", () => ({
  TopologyCanvas: () => <div data-testid="topology-canvas" />,
}));

const CLOCK = /^GET \/api\/v1\/clock$/;
const ADVANCE = "POST /api/v1/clock/advance";
const DENIED = /mutation is disabled in this environment/;
const POLL = 15_100;

/** The servers by the start of their address. */
let servers: Record<string, FakeSimulation>;
let server: FakeSimulation;
/** An answer that something in front of the server gives to the next advance. */
let refusal: { status: number; json: unknown } | undefined;

const wait = (ms = 100) => act(() => vi.advanceTimersByTimeAsync(ms));
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const jump = () => button("+1h");

async function openClock() {
  window.history.replaceState({}, "", "/?tab=workbench&mode=live");
  renderWithProviders(<App />);
  await wait();
  fireEvent.click(button(/^Virtual/));
  expect(jump()).toBeEnabled();
}

async function connect(change: { url?: string; token?: string }) {
  fireEvent.click(button(/Configure Live API connection/));
  if (change.url) fireEvent.change(screen.getByLabelText(/Base URL/), { target: { value: change.url } });
  if (change.token) fireEvent.change(screen.getByLabelText("Operator Token"), { target: { value: change.token } });
  fireEvent.click(button("Apply"));
  await wait();
  if (!screen.queryByRole("button", { name: "+1h" })) fireEvent.click(button(/^Virtual/));
}

beforeEach(() => {
  vi.useFakeTimers();
  window.localStorage.clear();
  window.sessionStorage.clear();
  server = new FakeSimulation();
  servers = { "": server };
  refusal = undefined;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const { origin, pathname } = new URL(url, "http://localhost");
    const answer = await (servers[origin] ?? server).answer(method, url);
    const { status, json } = (pathname.endsWith("/clock/advance") && refusal) || answer;
    return new Response(JSON.stringify(json), { status });
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  window.history.replaceState({}, "", "/");
});

describe("the clock controls after the server disabled them (#210)", () => {
  it("stay locked until a later answer says that they are enabled, and send nothing by themselves", async () => {
    await openClock();
    server.controlEnabled = false;
    const release = server.hold(CLOCK);
    fireEvent.click(jump());
    await wait();

    expect(jump()).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent(DENIED);
    release();
    await wait(POLL);
    expect(jump()).toBeDisabled();
    expect(button(/^Virtual/)).toHaveTextContent(/2026.*Read-Only/);

    server.controlEnabled = true;
    await wait(POLL);
    expect(jump()).toBeEnabled();
    expect(button(/^Virtual/)).not.toHaveTextContent("Read-Only");
    expect(screen.queryByText(DENIED)).not.toBeInTheDocument();
    await wait(POLL);
    expect(server.changes).toEqual([ADVANCE]);
  });

  it("take no answer from before the denial for a later one", async () => {
    await openClock();
    const releaseOld = server.hold(CLOCK);
    await wait(POLL);
    server.controlEnabled = false;
    fireEvent.click(jump());
    await wait();
    releaseOld();
    await wait();
    expect(jump()).toBeDisabled();

    await wait(POLL);
    expect(jump()).toBeDisabled();
  });

  it("stay locked while the clock cannot be read", async () => {
    await openClock();
    server.controlEnabled = false;
    server.clockIsDown = true;
    fireEvent.click(jump());
    await wait(POLL);
    expect(jump()).toBeDisabled();

    server.controlEnabled = true;
    await wait(POLL);
    expect(jump()).toBeDisabled();

    server.clockIsDown = false;
    await wait(POLL);
    expect(jump()).toBeEnabled();
  });

  it("lock when a later answer says that they are disabled", async () => {
    await openClock();
    server.controlEnabled = false;
    await wait(POLL);
    expect(jump()).toBeDisabled();
    expect(server.changes).toEqual([]);
  });
});

describe("the clock controls of another connection (#210)", () => {
  it.each(["clock", "denial"])("are not changed by a late %s of the previous one", async (late) => {
    const second = new FakeSimulation();
    servers["http://server-2:8080"] = second;
    await openClock();
    server.controlEnabled = false;
    second.controlEnabled = late === "denial";
    const release = server.hold(late === "denial" ? /clock\/advance$/ : CLOCK);
    if (late === "clock") server.controlEnabled = true;
    if (late === "clock") await wait(POLL);
    else fireEvent.click(jump());
    await wait();

    await connect({ url: "http://server-2:8080" });
    release();
    await wait();
    if (late === "denial") expect(jump()).toBeEnabled();
    else expect(jump()).toBeDisabled();
    expect(screen.queryByText(DENIED)).not.toBeInTheDocument();
    expect(second.changes).toEqual([]);
  });

  it("stay locked after a refusal that has another reason, until the operator token changes", async () => {
    await openClock();
    refusal = { status: 403, json: { code: "ADMIN_DISABLED", message: "Operators only" } };
    fireEvent.click(jump());
    await wait(POLL);

    expect(jump()).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("Operators only");
    expect(screen.queryByText(/control-enabled=false/)).not.toBeInTheDocument();

    refusal = undefined;
    await connect({ token: "operator" });
    expect(jump()).toBeEnabled();
    expect(server.changes).toEqual([ADVANCE]);
  });
});
