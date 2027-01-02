// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AtmView } from "./AtmView";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("AtmView (Phase 1)", () => {
  it("steps through the primary $200 / $80 / $120 mechanical jam flow and updates aria-live", async () => {
    const user = userEvent.setup();
    render(<AtmView mode="demo" networkId="sandbox" />);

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
  });

  it("gates UNKNOWN behind Resolve and displays authoritative 404 LEG_NOT_FOUND note", async () => {
    const user = userEvent.setup();
    render(<AtmView mode="demo" networkId="sandbox" />);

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
    render(<AtmView mode="demo" networkId="sandbox" />);

    await user.selectOptions(screen.getByLabelText("Fault scenario"), "conflicting-confirmation");
    const stepBtn = screen.getByRole("button", { name: "Step Forward" });
    for (let i = 0; i < 6; i++) {
      await user.click(stepBtn);
    }

    const alert = screen.getByRole("alert", { name: "Manual review required" });
    expect(alert).toHaveTextContent("ATM_CONFLICTING_OUTCOME");
    expect(screen.queryByRole("button", { name: "Resolve" })).not.toBeInTheDocument();
  });

  it("respects prefers-reduced-motion and disables controls in Live API Mode", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === "(prefers-reduced-motion: reduce)",
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));

    const { rerender } = render(<AtmView mode="demo" networkId="sandbox" />);
    const dispenser = screen.getByRole("region", { name: /Cash Dispenser/i });
    expect(dispenser.querySelector("[data-reduced-motion='true']")).toBeInTheDocument();

    rerender(<AtmView mode="live" networkId="sandbox" />);
    expect(screen.getByRole("button", { name: "Start Withdrawal" })).toBeDisabled();
    expect(screen.getByText(/Live API Mode unavailable in Phase 1/i)).toBeInTheDocument();
  });

  it("validates amount input and resets cleanly", async () => {
    const user = userEvent.setup();
    render(<AtmView mode="demo" networkId="sandbox" />);

    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "10.123" } });
    expect(screen.getByRole("alert")).toHaveTextContent(/exceeds USD precision/i);
    expect(screen.getByRole("button", { name: "Start Withdrawal" })).toBeDisabled();

    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "200.00" } });
    await user.click(screen.getByRole("button", { name: "Reset" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start Withdrawal" })).toBeEnabled();
  });
});
