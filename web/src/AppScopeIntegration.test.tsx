// @vitest-environment jsdom
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Network, TransferResponse } from "@/api/types";
import { renderWithProviders } from "@/test/renderWithProviders";
import { App } from "./App";

const api = vi.hoisted(() => ({
  listNetworks: vi.fn(),
  checkHealth: vi.fn(),
  getSimulationStatus: vi.fn(),
  getNetworkDirectory: vi.fn(),
  listFaults: vi.fn(),
  addFault: vi.fn(),
  deleteFault: vi.fn(),
  clearFaults: vi.fn(),
  createTransfer: vi.fn(),
  getTransfer: vi.fn(),
  getTrace: vi.fn(),
  resolveTransfer: vi.fn(),
  listTransfers: vi.fn(),
  getClock: vi.fn(),
}));

vi.mock("@/api/client", () => ({
  createFinSimApi: () => api,
  getStoredApiBaseUrl: () => "",
  getStoredOperatorToken: () => "",
  setStoredApiBaseUrl: vi.fn(),
  setStoredOperatorToken: vi.fn(),
  clearStoredOperatorToken: vi.fn(),
  isOperatorGuardError: () => false,
  formatMutationError: (_err: unknown, fallback: string) => fallback,
}));

vi.mock("@/features/workbench/TopologyCanvas", () => ({
  TopologyCanvas: () => <div data-testid="topology-canvas" />,
}));

vi.mock("@/components/clock/VirtualClockWidget", () => ({
  VirtualClockWidget: () => <div data-testid="virtual-clock" />,
}));

const networksFixture: Network[] = [
  {
    id: "sandbox",
    name: "Sandbox",
    currencies: ["USD"],
    memberIds: ["bank-a", "bank-b"],
    scheme: { id: "sandbox-v1", workflow: "wf.transfer.v1" },
    provenance: "SYNTHETIC",
  },
  {
    id: "other",
    name: "Other",
    currencies: ["USD"],
    memberIds: ["bank-a", "bank-b"],
    scheme: { id: "sandbox-v1", workflow: "wf.transfer.v1" },
    provenance: "SYNTHETIC",
  },
];

const unknownTransfer: TransferResponse = {
  transactionId: "tx-delayed",
  networkId: "sandbox",
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
  state: "UNKNOWN",
  currentStage: "CREDIT_DESTINATION",
  reasonCode: null,
  emittedBy: null,
  pendingAction: "RETRY_CREDIT",
  needsManualReview: false,
  from: { institutionId: "bank-a", accountReference: "ACC-1" },
  to: { institutionId: "bank-b", accountReference: "ACC-2" },
  money: { amount: "50.00", currency: "USD" },
  reference: "DELAYED-CHECK",
  stageHistory: [],
  provenance: "SYNTHETIC",
};

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  window.sessionStorage.clear();
  api.listNetworks.mockResolvedValue(networksFixture);
  api.checkHealth.mockResolvedValue(true);
  api.getSimulationStatus.mockResolvedValue({ activeRunId: "run-1", lifecycleStatus: "ACTIVE", draining: false });
  api.getNetworkDirectory.mockResolvedValue({
    networkId: "sandbox",
    name: "Sandbox",
    currencies: ["USD"],
    participants: [
      {
        id: "bank-a",
        name: "Bank A",
        type: "BANK",
        baseUrl: "http://bank-a:9001",
        capabilities: ["ACCOUNT_DEBIT", "ACCOUNT_CREDIT", "STATUS_QUERY"],
        status: "ACTIVE",
        provenance: "SYNTHETIC",
      },
      {
        id: "bank-b",
        name: "Bank B",
        type: "BANK",
        baseUrl: "http://bank-b:9002",
        capabilities: ["ACCOUNT_DEBIT", "ACCOUNT_CREDIT", "STATUS_QUERY"],
        status: "ACTIVE",
        provenance: "SYNTHETIC",
      },
    ],
  });
  api.listFaults.mockResolvedValue([]);
  api.clearFaults.mockResolvedValue(undefined);
  api.getTrace.mockResolvedValue({ transactionId: "tx-delayed", events: [] });
  api.listTransfers.mockResolvedValue({ items: [], total: 0, limit: 25, offset: 0 });
  api.getTransfer.mockResolvedValue(unknownTransfer);
  api.createTransfer.mockResolvedValue(unknownTransfer);
  api.resolveTransfer.mockResolvedValue({ ...unknownTransfer, state: "COMPLETED" });
});

afterEach(() => {
  cleanup();
  window.history.replaceState({}, "", "/");
  window.localStorage.clear();
  window.sessionStorage.clear();
});

describe("App and Workbench scope integration", () => {
  it.each([
    { label: "network switch", switchAction: "network" as const },
    { label: "Demo Mode switch", switchAction: "demo" as const },
  ])(
    "does not submit a transfer when Timeout preset addFault resolves after unmount and $label",
    async ({ switchAction }) => {
      const user = userEvent.setup();
      let resolveFault!: (rule: { faultId: string }) => void;
      api.addFault.mockReturnValue(
        new Promise<{ faultId: string }>((resolve) => {
          resolveFault = resolve;
        }),
      );
      window.history.replaceState({}, "", "/?tab=workbench&mode=live&network=sandbox");

      const { queryClient } = renderWithProviders(<App />);
      const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

      await user.click(await screen.findByRole("button", { name: /Timeout → UNKNOWN/ }));
      await user.click(screen.getByRole("button", { name: "Run Preset" }));
      await waitFor(() => expect(api.addFault).toHaveBeenCalledOnce());

      // Navigate away so WorkbenchView unmounts before the scope change.
      await user.click(screen.getAllByRole("button", { name: "Fault Rules" })[0]);
      if (switchAction === "network") {
        await user.selectOptions(await screen.findByRole("combobox", { name: /network/i }), "other");
      } else {
        await user.click(screen.getByRole("button", { name: "Demo Mode" }));
      }
      invalidateSpy.mockClear();

      await act(async () => {
        resolveFault({ faultId: "fault-unmounted" });
      });

      expect(api.createTransfer).not.toHaveBeenCalled();
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["faults", "live", ""] });
    },
  );

  it("defers actionable deep-link restoration while network validation is pending and clears on invalid network", async () => {
    let resolveNetworks!: (nets: Network[]) => void;
    api.listNetworks.mockReturnValue(
      new Promise<Network[]>((resolve) => {
        resolveNetworks = resolve;
      }),
    );
    window.history.replaceState({}, "", "/?tab=workbench&mode=live&network=missing&tx=tx-delayed");

    renderWithProviders(<App />);

    await waitFor(() => expect(api.getTransfer).toHaveBeenCalledWith("tx-delayed"));
    expect(screen.queryByRole("button", { name: "Resolve Transfer" })).not.toBeInTheDocument();
    expect(api.resolveTransfer).not.toHaveBeenCalled();

    await act(async () => {
      resolveNetworks([networksFixture[0]]);
    });

    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get("network")).toBe("sandbox");
      expect(params.get("tx")).toBeNull();
    });
    expect(screen.queryByRole("button", { name: "Resolve Transfer" })).not.toBeInTheDocument();
    expect(api.resolveTransfer).not.toHaveBeenCalled();
  });

  it("restores an UNKNOWN deep link once the requested network is confirmed", async () => {
    let resolveNetworks!: (nets: Network[]) => void;
    api.listNetworks.mockReturnValue(
      new Promise<Network[]>((resolve) => {
        resolveNetworks = resolve;
      }),
    );
    window.history.replaceState({}, "", "/?tab=workbench&mode=live&network=sandbox&tx=tx-delayed");

    renderWithProviders(<App />);

    await waitFor(() => expect(api.getTransfer).toHaveBeenCalledWith("tx-delayed"));
    expect(screen.queryByRole("button", { name: "Resolve Transfer" })).not.toBeInTheDocument();

    await act(async () => {
      resolveNetworks(networksFixture);
    });

    expect(await screen.findByRole("button", { name: "Resolve Transfer" })).toBeInTheDocument();
    expect(new URLSearchParams(window.location.search).get("tx")).toBe("tx-delayed");
  });

  it("shows a deep-linked payment in its own network, not in the one the link names", async () => {
    window.history.replaceState({}, "", "/?tab=workbench&mode=live&network=other&tx=tx-delayed");

    renderWithProviders(<App />);

    expect(await screen.findByRole("button", { name: "Resolve Transfer" })).toBeInTheDocument();
    expect(await screen.findByRole("combobox", { name: /network/i })).toHaveValue("sandbox");
    await waitFor(() => expect(window.location.search).toContain("network=sandbox"));
    expect(window.location.search).toContain("tx=tx-delayed");
    expect(screen.getByText("tx-delayed belongs to network sandbox. Switched to it.")).toBeInTheDocument();
  });

  it("switches to the network of a payment looked up by its ID", async () => {
    const user = userEvent.setup();
    window.history.replaceState({}, "", "/?tab=traces&mode=live&network=other");

    renderWithProviders(<App />);

    const network = await screen.findByRole("combobox", { name: /network/i });
    expect(network).toHaveValue("other");
    await user.type(screen.getByRole("textbox", { name: "Lookup transactionId" }), "tx-delayed");
    await user.click(screen.getByRole("button", { name: "Search transfer" }));

    await waitFor(() => expect(network).toHaveValue("sandbox"));
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("tx")).toBe("tx-delayed"));
    expect(screen.getByText("tx-delayed belongs to network sandbox. Switched to it.")).toBeInTheDocument();
  });

  it("does not open a payment whose network is not in the list", async () => {
    api.getTransfer.mockResolvedValue({ ...unknownTransfer, networkId: "removed" });
    window.history.replaceState({}, "", "/?tab=workbench&mode=live&network=other&tx=tx-delayed");

    renderWithProviders(<App />);

    expect(
      await screen.findByText("tx-delayed belongs to network removed, which is not available here."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Resolve Transfer" })).not.toBeInTheDocument();
    // The address follows in an effect, which can run after the message is on the page.
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("tx")).toBeNull());
    expect(new URLSearchParams(window.location.search).get("network")).toBe("other");
  });

  it.each(["network", "mode", "origin"])(
    "drops the reply to a Send that was awaited when the %s changed",
    async (change) => {
      const user = userEvent.setup();
      let reply!: (tx: TransferResponse) => void;
      api.createTransfer.mockReturnValue(
        new Promise<TransferResponse>((resolve) => {
          reply = resolve;
        }),
      );
      window.history.replaceState({}, "", "/?tab=workbench&mode=live&network=sandbox");

      renderWithProviders(<App />);

      const send = await screen.findByRole("button", { name: "Send Transfer" });
      await waitFor(() => expect(send).toBeEnabled());
      await user.click(send);
      await waitFor(() => expect(api.createTransfer).toHaveBeenCalledOnce());

      if (change === "network") {
        await user.selectOptions(await screen.findByRole("combobox", { name: /network/i }), "other");
      } else if (change === "mode") {
        await user.click(screen.getByRole("button", { name: "Demo Mode" }));
      } else {
        await user.click(
          screen.getByRole("button", { name: "Configure Live API connection and Operator Token" }),
        );
        await user.type(await screen.findByLabelText(/Base URL/i), "http://other-host:8080");
        await user.click(screen.getByRole("button", { name: "Apply" }));
      }
      await act(async () => reply(unknownTransfer));

      expect(screen.queryByRole("button", { name: "Resolve Transfer" })).not.toBeInTheDocument();
      expect(new URLSearchParams(window.location.search).get("tx")).toBeNull();
    },
  );

  /** Opens the UNKNOWN payment tx-delayed and starts its Resolve, whose reply the test gives. */
  async function resolveSlowly(tab: "workbench" | "traces") {
    const user = userEvent.setup();
    let succeed!: (tx: TransferResponse) => void;
    let fail!: (error: Error) => void;
    api.resolveTransfer.mockReturnValue(
      new Promise<TransferResponse>((resolve, reject) => {
        succeed = resolve;
        fail = reject;
      }),
    );
    window.history.replaceState({}, "", `/?tab=${tab}&mode=live&network=sandbox&tx=tx-delayed`);
    const { queryClient } = renderWithProviders(<App />);
    const resolveButton = await screen.findByRole("button", { name: "Resolve Transfer" });
    await waitFor(() => expect(resolveButton).toBeEnabled());
    await user.click(resolveButton);
    await waitFor(() => expect(api.resolveTransfer).toHaveBeenCalledWith("tx-delayed"));
    return { user, queryClient, succeed, fail };
  }

  const shownPayment = () => new URLSearchParams(window.location.search).get("tx");

  it.each(["succeeds", "fails"])("leaves a newer payment alone when a late Resolve %s", async (outcome) => {
    const { user, queryClient, succeed, fail } = await resolveSlowly("workbench");
    const send = screen.getByRole("button", { name: "Send Transfer" });
    await waitFor(() => expect(send).toBeEnabled());
    api.createTransfer.mockResolvedValueOnce({ ...unknownTransfer, transactionId: "tx-newer" });
    await user.click(send);
    await waitFor(() => expect(shownPayment()).toBe("tx-newer"));
    api.createTransfer.mockRejectedValueOnce(new Error("The newer payment has an error"));
    await user.click(screen.getByRole("button", { name: "Test 409 Conflict" }));
    const error = await screen.findByRole("alert");
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    await act(async () =>
      outcome === "succeeds"
        ? succeed({ ...unknownTransfer, state: "COMPLETED" })
        : fail(new Error("Resolve of tx-delayed failed")),
    );

    expect(shownPayment()).toBe("tx-newer");
    expect(screen.getByRole("alert")).toBe(error);
    expect(screen.queryByText(/tx-delayed (resolved|failed)/)).not.toBeInTheDocument();
    if (outcome === "succeeds") {
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ["transfers"] });
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ["trace", "live", "", "tx-delayed"] });
    }
  });

  it.each([
    ["succeeds", "Transfer tx-delayed resolved (COMPLETED)"],
    ["fails", "Could not resolve transfer tx-delayed: No answer from the server"],
  ])("keeps the error of a newer request when a Resolve that started before it %s", async (outcome, said) => {
    const { user, succeed, fail } = await resolveSlowly("workbench");
    const send = screen.getByRole("button", { name: "Send Transfer" });
    await waitFor(() => expect(send).toBeEnabled());
    api.createTransfer.mockRejectedValueOnce(new Error("The newer request failed"));
    await user.click(send);
    const error = await screen.findByRole("alert");

    await act(async () =>
      outcome === "succeeds"
        ? succeed({ ...unknownTransfer, state: "COMPLETED" })
        : fail(new Error("No answer from the server")),
    );

    expect((await screen.findByText(said)).closest("[aria-live]")).not.toBeNull();
    expect(screen.getByRole("alert")).toBe(error);
    expect(error).toHaveTextContent("The newer request failed");
  });

  it("replaces the error of the last Resolve when the next one fails", async () => {
    const { user, fail } = await resolveSlowly("workbench");
    await act(async () => fail(new Error("The first Resolve failed")));
    expect(await screen.findByRole("alert")).toHaveTextContent("The first Resolve failed");

    api.resolveTransfer.mockRejectedValueOnce(new Error("The second Resolve failed"));
    await user.click(screen.getByRole("button", { name: "Resolve Transfer" }));

    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("The second Resolve failed"));
  });

  describe("a Resolve answered with another transaction ID", () => {
    /** Starts a Resolve of tx-delayed through the real client. The server answers for tx-newer. */
    async function resolveWithWrongAnswer() {
      let answer!: () => void;
      const body = JSON.stringify({ ...unknownTransfer, transactionId: "tx-newer", state: "COMPLETED" });
      vi.stubGlobal(
        "fetch",
        vi.fn(() => new Promise((resolve) => { answer = () => resolve(new Response(body)); })),
      );
      const { createFinSimApi } = await vi.importActual<typeof import("@/api/client")>("@/api/client");
      const user = userEvent.setup();
      api.resolveTransfer.mockImplementation(createFinSimApi("live", "").resolveTransfer);
      window.history.replaceState({}, "", "/?tab=workbench&mode=live&network=sandbox&tx=tx-delayed");
      renderWithProviders(<App />);
      await user.click(await screen.findByRole("button", { name: "Resolve Transfer" }));
      await waitFor(() => expect(fetch).toHaveBeenCalledOnce());
      return { user, answer };
    }

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it("is an error and keeps the selected payment", async () => {
      const { answer } = await resolveWithWrongAnswer();

      await act(async () => answer());

      expect(await screen.findByRole("alert")).toHaveTextContent("INVALID_RESPONSE");
      expect(shownPayment()).toBe("tx-delayed");
      expect(screen.getByRole("button", { name: "Resolve Transfer" })).toBeEnabled();
      expect(screen.queryByText(/resolved \(COMPLETED\)/)).not.toBeInTheDocument();
    });

    it("does not say that the payment opened meanwhile is resolved", async () => {
      const { user, answer } = await resolveWithWrongAnswer();
      const send = screen.getByRole("button", { name: "Send Transfer" });
      await waitFor(() => expect(send).toBeEnabled());
      api.createTransfer.mockResolvedValueOnce({ ...unknownTransfer, transactionId: "tx-newer" });
      await user.click(send);
      await waitFor(() => expect(shownPayment()).toBe("tx-newer"));

      await act(async () => answer());

      expect(shownPayment()).toBe("tx-newer");
      expect(await screen.findByRole("button", { name: "Resolve Transfer" })).toBeEnabled();
      expect(screen.queryByText(/resolved \(COMPLETED\)/)).not.toBeInTheDocument();
    });
  });

  it.each([
    ["workbench", "Traces"],
    ["traces", "Workbench"],
  ] as const)("says once that a Resolve failed after its view (%s) was left", async (tab, next) => {
    const { user, fail } = await resolveSlowly(tab);
    await user.click(screen.getAllByRole("button", { name: next })[0]);
    expect(await screen.findByRole("button", { name: "Resolving..." })).toBeDisabled();

    await act(async () => fail(new Error("No answer from the server")));

    const said = await screen.findAllByText(/No answer from the server/);
    expect(said).toHaveLength(1);
    expect(said[0].closest("[aria-live], [role=alert]")).not.toBeNull();
    expect(shownPayment()).toBe("tx-delayed");
    expect(screen.getByRole("button", { name: "Resolve Transfer" })).toBeEnabled();
  });

  it("drops the failure of a Resolve of a left view once another payment is open", async () => {
    const { user, fail } = await resolveSlowly("workbench");
    await user.click(screen.getAllByRole("button", { name: "Traces" })[0]);
    api.getTransfer.mockResolvedValue({ ...unknownTransfer, transactionId: "tx-newer" });
    await user.type(await screen.findByRole("textbox", { name: "Lookup transactionId" }), "tx-newer");
    await user.click(screen.getByRole("button", { name: "Search transfer" }));
    await waitFor(() => expect(shownPayment()).toBe("tx-newer"));

    await act(async () => fail(new Error("No answer from the server")));

    expect(screen.queryByText(/No answer from the server/)).not.toBeInTheDocument();
  });

  it("does not take a Resolve in another network for one of the payment on the page", async () => {
    const { user } = await resolveSlowly("traces");
    expect(await screen.findByRole("button", { name: "Resolving..." })).toBeDisabled();
    await user.selectOptions(await screen.findByRole("combobox", { name: /network/i }), "other");
    api.getTransfer.mockResolvedValue({ ...unknownTransfer, networkId: "other" });
    await user.type(await screen.findByRole("textbox", { name: "Lookup transactionId" }), "tx-delayed");
    await user.click(screen.getByRole("button", { name: "Search transfer" }));

    expect(await screen.findByRole("button", { name: "Resolve Transfer" })).toBeEnabled();
  });
});
