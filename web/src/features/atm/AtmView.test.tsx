// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "@/test/renderWithProviders";
import { AtmView } from "./AtmView";

vi.mock("@xyflow/react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@xyflow/react")>();
  return {
    ...actual,
    Handle: () => null,
    Background: () => null,
    Controls: () => null,
    useReactFlow: () => ({ fitView: vi.fn() }),
    ReactFlow: ({
      nodes,
      nodeTypes,
      children,
    }: {
      nodes: { id: string; type?: string; data: unknown }[];
      nodeTypes: Record<string, React.ComponentType<{ data: unknown }>>;
      children: React.ReactNode;
    }) => (
      <div data-testid="atm-reactflow">
        {nodes.map((node) => {
          const NodeComponent = nodeTypes[node.type ?? ""];
          return NodeComponent ? (
            <div key={node.id} data-testid="node" data-id={node.id}>
              <NodeComponent data={node.data} />
            </div>
          ) : null;
        })}
        {children}
      </div>
    ),
  };
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("AtmView (Phase 2)", () => {
  it("steps through the primary $200 / $80 / $120 flow, renders ATM topology, and mounts TraceWaterfall", async () => {
    const user = userEvent.setup();
    renderWithProviders(<AtmView mode="demo" networkId="sandbox" />);

    const topology = screen.getByRole("region", { name: "ATM Network Topology" });
    const atmGroup = within(topology).getByRole("group", { name: /atm-01/i });
    expect(within(atmGroup).getByText("atm-01")).toBeInTheDocument();
    expect(within(atmGroup).getByText("ATM")).toBeInTheDocument();

    const stepBtn = screen.getByRole("button", { name: "Step Forward" });
    for (let i = 0; i < 5; i++) {
      await user.click(stepBtn);
    }

    const recon = screen.getByRole("region", { name: "Three-Way Reconciliation" });
    expect(within(recon).getByText("Valid")).toBeInTheDocument();
    expect(within(recon).getByText("200.00 = 80.00 + 120.00")).toBeInTheDocument();
    expect(within(recon).getByText("-$80.00")).toBeInTheDocument();
    expect(within(recon).getByText("+$120.00")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("COMPLETED");

    const waterfall = screen.getByRole("region", { name: /Withdrawal Trace Waterfall/i });
    expect(within(waterfall).getByText(/WITHDRAWAL_REQUESTED/)).toBeInTheDocument();
    expect(within(waterfall).getByText(/DEBIT_COMMITTED/)).toBeInTheDocument();
    expect(within(waterfall).getByText(/DISPENSE_STATUS_CONFIRMED/)).toBeInTheDocument();
    expect(within(waterfall).getByText(/COMPENSATING_CREDIT_POSTED/)).toBeInTheDocument();
  });

  it("gates UNKNOWN behind Resolve and displays authoritative 404 LEG_NOT_FOUND note", async () => {
    const user = userEvent.setup();
    renderWithProviders(<AtmView mode="demo" networkId="sandbox" />);

    await user.selectOptions(screen.getByLabelText("Fault scenario"), "unknown-timeout");
    const stepBtn = screen.getByRole("button", { name: "Step Forward" });
    for (let i = 0; i < 4; i++) {
      await user.click(stepBtn);
    }

    const gate = screen.getByRole("region", { name: "Physical outcome unverified" });
    expect(within(gate).getByText(/Automatic compensation is blocked/i)).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("QUERY_DISPENSE");

    await user.click(within(gate).getByRole("button", { name: "Resolve" }));

    const note = screen.getByRole("note", { name: "Authoritative 404 explanation" });
    expect(note).toHaveTextContent(/no dispense was ever recorded/i);
    expect(screen.getByRole("status")).toHaveTextContent("REJECTED");
  });

  it("shows manual review with NO Resolve button on conflicting confirmation", async () => {
    const user = userEvent.setup();
    renderWithProviders(<AtmView mode="demo" networkId="sandbox" />);

    await user.selectOptions(screen.getByLabelText("Fault scenario"), "conflicting-confirmation");
    const stepBtn = screen.getByRole("button", { name: "Step Forward" });
    for (let i = 0; i < 6; i++) {
      await user.click(stepBtn);
    }

    const alert = screen.getByRole("alert", { name: "Manual review required" });
    expect(alert).toHaveTextContent("ATM_CONFLICTING_OUTCOME");
    expect(screen.queryByRole("button", { name: "Resolve" })).not.toBeInTheDocument();
  });

  it("respects prefers-reduced-motion and disables Demo controls in Live API Mode", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === "(prefers-reduced-motion: reduce)",
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            networkId: "sandbox",
            name: "Sandbox",
            currencies: ["USD"],
            participants: [
              {
                id: "bank-a",
                name: "Bank A",
                type: "BANK",
                baseUrl: "http://bank-a",
                capabilities: ["ACCOUNT_DEBIT", "ACCOUNT_CREDIT", "STATUS_QUERY"],
                status: "ACTIVE",
                provenance: "SYNTHETIC",
              },
            ],
          }),
          { status: 200 },
        ),
      ),
    );

    renderWithProviders(<AtmView mode="demo" networkId="sandbox" />);
    const dispenser = screen.getByRole("region", { name: /Cash Dispenser/i });
    expect(dispenser.querySelector("[data-reduced-motion='true']")).toBeInTheDocument();

    cleanup();
    renderWithProviders(<AtmView mode="live" networkId="sandbox" />);
    expect(screen.getByRole("button", { name: "Start Withdrawal" })).toBeDisabled();
    expect(await screen.findByText(/ATM capability unavailable on sandbox/i)).toBeInTheDocument();
  });

  it("enables Live ATM withdrawal when network advertises CASH_DISPENSE and STATUS_QUERY", async () => {
    const user = userEvent.setup();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            networkId: "sandbox",
            name: "Sandbox",
            currencies: ["USD"],
            participants: [
              {
                id: "atm-01",
                name: "ATM 01",
                type: "ATM",
                baseUrl: "http://atm-01:9005",
                capabilities: ["CASH_DISPENSE", "STATUS_QUERY"],
                status: "ACTIVE",
                provenance: "SYNTHETIC",
              },
            ],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            networkId: "sandbox",
            createdAt: "2027-01-01T00:00:00Z",
            updatedAt: "2027-01-01T00:00:00Z",
            transactionId: "tx-live-0001",
            state: "COMPLETED",
            currentStage: "COMPLETED",
            reasonCode: null,
            emittedBy: null,
            pendingAction: "NONE",
            needsManualReview: false,
            from: { institutionId: "bank-a", accountReference: "ACC-1" },
            to: { institutionId: "atm-01", accountReference: "TERMINAL" },
            money: { amount: "200.00", currency: "USD" },
            reference: "ATM-mechanical-jam",
            stageHistory: [],
            provenance: "SYNTHETIC",
          }),
          { status: 201 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            transactionId: "tx-live-0001",
            networkId: "sandbox",
            terminalId: "atm-01",
            state: "COMPLETED",
            pendingAction: "NONE",
            needsManualReview: false,
            requestedAmount: "200.00",
            dispensedAmount: "80.00",
            unfulfilledAmount: "120.00",
            currency: "USD",
            hardwareState: "PARTIALLY_DISPENSED",
            reasonCode: "ATM_HARDWARE_FAULT",
            adjustmentTransactionId: "tx-live-0001-adj",
            adjustmentIdempotencyKey: "finsim:adjustment:tx-live-0001:reversal",
            conflictingEventDetected: false,
            from: { institutionId: "bank-a", accountReference: "ACC-1" },
            provenance: "SYNTHETIC",
          }),
          { status: 200 },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    renderWithProviders(<AtmView mode="live" networkId="sandbox" />);
    const submitBtn = await screen.findByRole("button", { name: "Submit Live Withdrawal" });
    await user.click(submitBtn);

    const liveRegion = await screen.findByRole("region", { name: "Live ATM Withdrawal Result" });
    expect(liveRegion).toHaveTextContent("tx-live-0001");
    expect(liveRegion).toHaveTextContent("PARTIALLY_DISPENSED");
  });

  it("validates amount input and resets cleanly", async () => {
    const user = userEvent.setup();
    renderWithProviders(<AtmView mode="demo" networkId="sandbox" />);

    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "10.123" } });
    expect(screen.getByRole("alert")).toHaveTextContent(/exceeds USD precision/i);
    expect(screen.getByRole("button", { name: "Start Withdrawal" })).toBeDisabled();

    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "200.00" } });
    await user.click(screen.getByRole("button", { name: "Reset" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start Withdrawal" })).toBeEnabled();
  });
});
