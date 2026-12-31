// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { demoEngine, resetDemoEngine } from "@/mocks/demoEngine";
import { renderWithProviders } from "@/test/renderWithProviders";
import { App } from "./App";

vi.mock("@/features/workbench/TopologyCanvas", () => ({
  TopologyCanvas: () => <div data-testid="topology-canvas" />,
}));

const EXPIRED = /belonged to a Demo session that has ended/;
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const link = () => window.location.search;

async function send(amount: string, reference: string) {
  await act(async () => {
    await demoEngine.createTransfer("sandbox", `key-${reference}`, {
      from: { institutionId: "bank-a", accountReference: "ACC-1" },
      to: { institutionId: "bank-b", accountReference: "ACC-2" },
      money: { amount, currency: "USD" },
      reference,
    });
  });
}

/** Goes to a history entry, as Back and Forward do. */
async function goTo(search: string) {
  window.history.replaceState({}, "", `/${search}`);
  window.dispatchEvent(new PopStateEvent("popstate"));
  await wait(1_000);
}

/** Opens a payment of this session from the history and returns its link. */
async function openFromTraces(transactionId: string) {
  // A payment sent straight to the engine is in the list once the view opens anew.
  for (const view of ["Workbench", "Traces"]) {
    fireEvent.click(screen.getAllByRole("button", { name: view })[0]);
    await wait(1_000);
  }
  fireEvent.click(screen.getByRole("button", { name: new RegExp(transactionId) }));
  await wait(1_000);
  return link();
}

async function reset() {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  fireEvent.click(screen.getByRole("button", { name: "Reset" }));
  await wait(1_000);
}

function expectNoPayment(transactionId: string) {
  expect(screen.getByRole("status", { name: "Payment not available" })).toHaveTextContent(transactionId);
  expect(screen.queryByText(/ref: /)).not.toBeInTheDocument();
  expect(screen.queryByText("This session only")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Resolve Transfer" })).not.toBeInTheDocument();
}

beforeEach(async () => {
  vi.useFakeTimers();
  resetDemoEngine();
  window.localStorage.clear();
  window.history.replaceState({}, "", "/?tab=workbench&mode=demo&network=sandbox");
  renderWithProviders(<App />);
  await wait(500);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  resetDemoEngine();
  window.history.replaceState({}, "", "/");
  window.localStorage.clear();
});

describe("links to Demo payments (#317)", () => {
  it("never opens a newer payment that reuses the ID of an old one", async () => {
    await send("50.00", "old-payment");
    const old = await openFromTraces("tx-00001");
    expect(screen.getByText("ref: old-payment")).toBeInTheDocument();
    expect(screen.getByText("This session only")).toBeInTheDocument();

    await reset();
    await send("25.00", "new-payment");
    const fresh = await openFromTraces("tx-00001");
    expect(fresh).not.toBe(old);

    const lookup = vi.spyOn(demoEngine, "getTransfer");
    await goTo(old);
    expectNoPayment("tx-00001");
    expect(screen.getByText(EXPIRED)).toBeInTheDocument();
    expect(lookup).not.toHaveBeenCalled();
    expect(link()).toBe(old);

    await goTo(fresh);
    expect(screen.getByText("ref: new-payment")).toBeInTheDocument();
    expect(screen.queryByText(EXPIRED)).not.toBeInTheDocument();
  });

  it("keeps the payment and its session while the user moves within one session", async () => {
    await send("50.00", "old-payment");
    const opened = await openFromTraces("tx-00001");
    const session = new URLSearchParams(opened).get("demoSession");
    expect(session).toBeTruthy();

    for (const view of ["Network", "Fault Rules", "Workbench", "Traces"]) {
      fireEvent.click(screen.getAllByRole("button", { name: view })[0]);
      await wait(1_000);
      const now = new URLSearchParams(link());
      expect([now.get("tx"), now.get("demoSession")]).toEqual(["tx-00001", session]);
    }
    expect(screen.getByText("ref: old-payment")).toBeInTheDocument();

    await goTo(opened.replace("tab=traces", "tab=workbench"));
    expect(screen.getByText("ref: old-payment")).toBeInTheDocument();
    expect(screen.queryByRole("status", { name: "Payment not available" })).not.toBeInTheDocument();
  });

  it("never shows the trace of an old payment for a new one with the same ID", async () => {
    const sendUnknown = async (target: string, stage: "DEBIT" | "CREDIT", amount: string) => {
      demoEngine.addFault({ target, type: "TIMEOUT", stage, behavior: "BEFORE_PROCESSING", times: 1 });
      await send(amount, `${stage}-lost`);
      expect(demoEngine.getTransfer("tx-00001").state).toBe("UNKNOWN");
    };
    // Only the first payment gets as far as the credit.
    await sendUnknown("bank-b", "CREDIT", "50.00");
    await openFromTraces("tx-00001");
    await wait(500);
    expect(screen.getAllByText(/CREDIT_LEG/)).not.toHaveLength(0);

    await reset();
    await sendUnknown("bank-a", "DEBIT", "25.00");
    fireEvent.click(screen.getAllByRole("button", { name: "Workbench" })[0]);
    await wait(1_000);
    fireEvent.click(screen.getAllByRole("button", { name: "Traces" })[0]);
    await wait(1_000);
    fireEvent.click(screen.getByRole("button", { name: /tx-00001/ }));
    let wasLoading = false;
    for (let ms = 0; ms < 500; ms += 10) {
      await wait(10);
      expect(screen.queryByText(/CREDIT_LEG/)).not.toBeInTheDocument();
      wasLoading ||= screen.queryByText("Loading trace…") !== null;
    }
    expect(wasLoading).toBe(true);
    expect(screen.getAllByText(/DEBIT_LEG/)).not.toHaveLength(0);
  });

  it("does not fall back to the ID when a link names no session", async () => {
    await send("50.00", "old-payment");
    await goTo("?tab=traces&mode=demo&network=sandbox&tx=tx-00001");
    expectNoPayment("tx-00001");
    expect(screen.getByText(EXPIRED)).toBeInTheDocument();
  });

  it("keeps the note for a link that names a network of the ended session", async () => {
    await goTo("?tab=traces&mode=demo&network=gone&tx=tx-00001&demoSession=ended");
    expectNoPayment("tx-00001");
    expect(screen.getByText(EXPIRED)).toBeInTheDocument();
  });

  it("says that this session has no payment with an unknown ID", async () => {
    await send("50.00", "old-payment");
    const known = await openFromTraces("tx-00001");
    await goTo(known.replace("tx-00001", "tx-00099"));
    expectNoPayment("tx-00099");
    expect(screen.queryByText(EXPIRED)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    await wait(500);
    expect(screen.queryByRole("status", { name: "Payment not available" })).not.toBeInTheDocument();
    expect(link()).not.toMatch(/tx=|demoSession=/);
  });

  it("leaves the session out of a Live link", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("offline"));
    await goTo("?tab=traces&mode=live&network=sandbox&tx=tx-1&demoSession=ended");
    expect(screen.queryByText(EXPIRED)).not.toBeInTheDocument();
    expect(link()).not.toContain("demoSession");
  });
});
