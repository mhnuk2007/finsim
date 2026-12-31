// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthorizationResponse } from "@/api/types";
import { App } from "@/App";
import { demoEngine, resetDemoEngine } from "@/mocks/demoEngine";
import { renderWithProviders } from "@/test/renderWithProviders";

vi.mock("@/features/workbench/TopologyCanvas", () => ({
  TopologyCanvas: () => <div data-testid="topology-canvas" />,
}));

function open(mode: "demo" | "live") {
  window.history.replaceState(null, "", `/?tab=cards&mode=${mode}&network=sandbox`);
  renderWithProviders(<App />);
  return userEvent.setup();
}

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const press = async (user: ReturnType<typeof userEvent.setup>, name: string | RegExp) => {
  await waitFor(() => expect(button(name)).toBeEnabled());
  await user.click(button(name));
};
const ACTIONS = ["Capture part", "Final capture", "Capture all", "Void"];
const panel = () => screen.findByRole("region", { name: /^Hold / });
const shownAmounts = (group: string | RegExp) =>
  Array.from(screen.getByRole("group", { name: group }).querySelectorAll("dd"), (dd) => dd.textContent);
const timeline = () =>
  within(screen.getByRole("region", { name: "Steps of the hold" }))
    .getAllByRole("row")
    .slice(1)
    .map((row) => within(row).getAllByRole("cell").map((cell) => cell.textContent));
const loseReply = () =>
  demoEngine.addFault({
    target: "bank-b",
    type: "TIMEOUT",
    stage: "CREDIT",
    behavior: "RESPONSE_LOST_AFTER_PROCESSING",
    times: 1,
  });

beforeEach(() => {
  resetDemoEngine();
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

describe("the Cards view in Demo Mode (#213)", () => {
  it("takes a hold from Authorize over a partial capture to a void", async () => {
    const user = open("demo");
    expect(screen.getByText(/No hold yet/)).toBeVisible();
    await press(user, "Authorize");

    expect(await panel()).toHaveTextContent("AUTHORIZED");
    expect(shownAmounts("This hold")).toEqual(["USD 100.00", "USD 0.00", "USD 0.00", "USD 100.00"]);
    expect(shownAmounts(/Cardholder/)).toEqual(["USD 1,000.00", "USD 100.00", "USD 900.00"]);
    expect(screen.getByText("(in 2h)", { exact: false })).toBeVisible();

    await press(user, "Capture part");
    await screen.findByText("PARTIALLY_CAPTURED");
    expect(shownAmounts("This hold")).toEqual(["USD 100.00", "USD 40.00", "USD 0.00", "USD 60.00"]);
    expect(shownAmounts(/Cardholder/)).toEqual(["USD 960.00", "USD 60.00", "USD 900.00"]);

    await press(user, "Void");
    await screen.findByText("VOIDED");
    expect(shownAmounts("This hold")).toEqual(["USD 100.00", "USD 40.00", "USD 60.00", "USD 0.00"]);
    for (const name of [...ACTIONS, "Advance clock to expiry"]) expect(button(name)).toBeDisabled();
    expect(timeline().map(([, ...cells]) => cells)).toEqual([
      ["Authorized USD 100.00", "1,000.00", "100.00", "900.00"],
      ["Capture of USD 40.00: COMPLETEDTrace of tx-00001", "960.00", "60.00", "900.00"],
      ["Voided, released USD 60.00", "960.00", "0.00", "960.00"],
    ]);
    expect(timeline()[0][0]).toBe("2026-01-01 00:00:00Z");
  });

  it("expires a hold with the clock, in the view and with the clock of the header", async () => {
    const user = open("demo");
    await press(user, "Authorize");
    await press(user, "Advance clock to expiry");
    await screen.findByText("EXPIRED");
    expect(timeline()[1]).toEqual([
      "2026-01-01 02:00:00Z", "Expired, released USD 100.00", "1,000.00", "0.00", "1,000.00",
    ]);
    for (const name of ACTIONS) expect(button(name)).toBeDisabled();

    await press(user, "Authorize");
    await waitFor(() => expect(button(/^auth-00002/)).toHaveAttribute("aria-pressed", "true"));
    await user.click(button(/^Virtual/));
    await press(user, "+24h");
    await waitFor(() => expect(timeline()).toHaveLength(2));
    expect(timeline()[1][0]).toBe("2026-01-01 04:00:00Z");

    await user.click(button(/^auth-00001/));
    expect(await screen.findByRole("region", { name: "Hold auth-00001" })).toBeVisible();
  });

  it("blocks the hold while a capture is UNKNOWN, and keeps the timeline over Resolve in Traces", async () => {
    loseReply();
    const user = open("demo");
    await press(user, "Authorize");
    await press(user, "Final capture");
    const notice = await screen.findByText(/is UNKNOWN. Capture and void are blocked/);
    expect(notice).toHaveTextContent("tx-00001");
    for (const name of ACTIONS) expect(button(name)).toBeDisabled();
    expect(shownAmounts(/Cardholder/)).toEqual(["USD 1,000.00", "USD 100.00", "USD 900.00"]);

    await user.click(button("Open the capture to resolve it"));
    await press(user, "Resolve Transfer");
    await waitFor(() => expect(screen.queryByRole("button", { name: "Resolve Transfer" })).toBeNull());
    await user.click(screen.getAllByRole("button", { name: "Cards" })[0]);

    await screen.findByText("CAPTURED");
    expect(screen.queryByText(/blocked/)).toBeNull();
    expect(timeline().map(([, ...cells]) => cells)).toEqual([
      ["Authorized USD 100.00", "1,000.00", "100.00", "900.00"],
      ["Capture of USD 40.00: UNKNOWNTrace of tx-00001", "1,000.00", "100.00", "900.00"],
      ["Capture of USD 40.00: resolved, COMPLETEDTrace of tx-00001", "960.00", "0.00", "960.00"],
    ]);
  });

  it("releases an expiry that was due once the capture is resolved", async () => {
    loseReply();
    const user = open("demo");
    await press(user, "Authorize");
    await press(user, "Capture part");
    await press(user, "Advance clock to expiry");
    await screen.findByText(/so is the expiry, which is due/);
    expect(button("Advance clock to expiry")).toBeDisabled();

    await user.click(button("Open the capture to resolve it"));
    await press(user, "Resolve Transfer");
    await waitFor(() => expect(screen.queryByRole("button", { name: "Resolve Transfer" })).toBeNull());
    await user.click(screen.getAllByRole("button", { name: "Cards" })[0]);
    await screen.findByText("EXPIRED");
    const [, , resolved, expired] = timeline();
    expect(resolved[1]).toContain("resolved, COMPLETED");
    expect(expired[1]).toBe("Expired, released USD 60.00");
    expect(expired[0]).toBe(resolved[0]);
    expect(expired.slice(2)).toEqual(["960.00", "0.00", "960.00"]);
  });

  it("says why a capture was refused, and keeps the hold", async () => {
    const user = open("demo");
    await press(user, "Authorize");
    const amount = await screen.findByLabelText("Amount to capture, USD");
    await user.clear(amount);
    expect(button("Capture part")).toBeDisabled();
    await user.type(amount, "100.01");
    await press(user, "Capture part");
    expect(await screen.findByRole("alert")).toHaveTextContent("Capture exceeds the remaining hold");
    expect(timeline()).toHaveLength(1);
    await press(user, "Capture all");
    await screen.findByText("CAPTURED");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("ends the holds with a reset, although the next one has the same ID", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const user = open("demo");
    await press(user, "Authorize");
    await press(user, "Capture all");
    await screen.findByText("CAPTURED");
    await user.click(button("Reset"));
    expect(await screen.findByText(/No hold yet/)).toBeVisible();
    await press(user, "Authorize");
    expect(await panel()).toHaveTextContent("auth-00001AUTHORIZED");
    expect(timeline()).toHaveLength(1);
  });
});

describe("the Cards view on the Live API (#213)", () => {
  /** A server with one hold. `lose` applies the next change of that path and loses its answer. */
  function serve({ controlEnabled = true } = {}) {
    const posts: { path: string; key: string | null; body: unknown }[] = [];
    const server = { posts, lose: "", controlEnabled, clockIsDown: false };
    const bank = (id: string) => ({
      id, name: id, type: "BANK", baseUrl: "http://bank", status: "ACTIVE", provenance: "SYNTHETIC",
      capabilities: ["ACCOUNT_DEBIT", "ACCOUNT_CREDIT", "STATUS_QUERY"],
    });
    let hold: AuthorizationResponse = {
      authorizationId: "live-hold", networkId: "sandbox", currency: "USD", state: "AUTHORIZED",
      from: { institutionId: "bank-a", accountReference: "ACC-1" },
      to: { institutionId: "bank-b", accountReference: "ACC-2" },
      authorizedAmount: "100.00000000", capturedAmount: "0.00000000", voidedAmount: "0.00000000",
      remainingHold: "100.00000000", expiresAt: "2026-01-01T02:00:00.123456Z",
      captureTransferIds: [], provenance: "SYNTHETIC",
    };
    const answer = (path: string): unknown => {
      if (path.endsWith("/directory")) {
        return { networkId: "sandbox", name: "Sandbox", currencies: ["USD"], participants: [bank("bank-a"), bank("bank-b")] };
      }
      if (path === "/api/v1/networks") {
        return [{ id: "sandbox", name: "Sandbox", currencies: ["USD"], memberIds: ["bank-a", "bank-b"] }];
      }
      if (path === "/api/v1/clock") {
        return { virtualNow: "2026-01-01T00:00:00Z", baseline: "2026-01-01T00:00:00Z", pendingEvents: 1, controlEnabled: server.controlEnabled };
      }
      if (path.endsWith("/capture")) {
        hold = {
          ...hold, state: "PARTIALLY_CAPTURED", capturedAmount: "40.00000000",
          remainingHold: "60.00000000", captureTransferIds: ["tx-live"],
        };
        return { ...hold, captureTransferId: "tx-live", captureTransferState: "COMPLETED" };
      }
      if (path.startsWith("/api/v1/authorizations")) return hold;
      return { status: "UP" };
    };
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input), "http://localhost").pathname;
      if (init?.method === "POST") {
        const key = new Headers(init.headers).get("Idempotency-Key");
        posts.push({ path, key, body: init.body && JSON.parse(String(init.body)) });
      }
      const isDenied = path.endsWith("/clock/advance") && !server.controlEnabled;
      if (isDenied || (path === "/api/v1/clock" && server.clockIsDown)) {
        const code = isDenied ? "SIMULATION_CONTROL_DISABLED" : "UNAVAILABLE";
        return new Response(JSON.stringify({ code, message: code }), { status: isDenied ? 403 : 503 });
      }
      const body = answer(path);
      if (init?.method === "POST" && server.lose && path.endsWith(server.lose)) {
        server.lose = "";
        throw new TypeError("connection lost");
      }
      return new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
    }));
    return server;
  }

  it("shows a hold without balances, and locks the clock where the server does", async () => {
    const server = serve({ controlEnabled: false });
    const user = open("live");
    await press(user, "Authorize");
    expect(await panel()).toHaveTextContent("no endpoint for balances yet");
    expect(shownAmounts("This hold")[3]).toBe("USD 100.00");
    expect(screen.queryByRole("columnheader", { name: "Available" })).toBeNull();
    expect(button("Advance clock to expiry")).toBeDisabled();
    expect(screen.getByText(/doesn't let clients move its virtual clock/)).toBeVisible();
    expect(button("Capture part")).toBeEnabled();
    expect(server.posts[0].body).toMatchObject({ networkId: "sandbox", ttl: "PT2H" });
  });

  it("locks the clock after a denial until the server says that it can move again (#210)", async () => {
    const server = serve();
    const user = open("live");
    await press(user, "Authorize");
    await panel();
    server.controlEnabled = false;
    server.clockIsDown = true;
    await press(user, "Advance clock to expiry");
    expect(await screen.findByText(/doesn't let clients move its virtual clock/)).toBeVisible();
    expect(button("Advance clock to expiry")).toBeDisabled();

    server.controlEnabled = true;
    server.clockIsDown = false;
    await press(user, "Capture part");
    await waitFor(() => expect(button("Advance clock to expiry")).toBeEnabled());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(server.posts.filter(({ path }) => path.endsWith("/clock/advance"))).toHaveLength(1);
  });

  it("repeats a request whose answer was lost with its key", async () => {
    const server = serve();
    const user = open("live");
    server.lose = "/authorizations";
    await press(user, "Authorize");
    await screen.findByRole("alert");
    await press(user, "Authorize");
    await panel();
    await press(user, "Authorize");
    await waitFor(() => expect(server.posts).toHaveLength(3));
    const [first, second, third] = server.posts.map(({ key }) => key);
    expect(second).toBe(first);
    expect(third).not.toBe(first);
  });

  it("shows a capture whose answer was lost once the server tells of it", async () => {
    const server = serve();
    const user = open("live");
    await press(user, "Authorize");
    server.lose = "/capture";
    await press(user, "Capture part");
    await screen.findByText("PARTIALLY_CAPTURED");
    await waitFor(() =>
      expect(timeline()[1]).toEqual(["–", "Capture: COMPLETEDTrace of tx-live"]),
    );
  });
});
