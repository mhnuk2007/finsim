// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { parseCockpitUrlState } from "@/lib/urlState";
import { ScenariosView } from "./ScenariosView";

afterEach(cleanup);

describe("ScenariosView (Phase 1)", () => {
  it("loads the built-in lost-credit fixture and keeps execution explicitly disabled", () => {
    render(<ScenariosView mode="demo" networkId="sandbox" />);

    expect(screen.getByRole("heading", { name: "Scenario Runner" })).toBeInTheDocument();
    const validationRegion = screen.getByRole("region", { name: "Validation Result" });
    expect(within(validationRegion).getByText("VALID (YAML)")).toBeInTheDocument();
    expect(within(validationRegion).getByText("lost-credit-timeout-and-recovery")).toBeInTheDocument();
    expect(within(validationRegion).getByText("fault-timeout-bank-b-credit")).toBeInTheDocument();

    const runButton = screen.getByRole("button", { name: "Run Scenario (Phase 2)" });
    expect(runButton).toBeDisabled();
    expect(runButton).toHaveAccessibleDescription(/Execution is disabled in Phase 1/);
  });

  it("marks edits as unvalidated and announces validation errors on explicit click", async () => {
    const user = userEvent.setup();
    render(<ScenariosView mode="demo" networkId="sandbox" />);

    const editor = screen.getByLabelText(/Scenario YAML or JSON/);
    await user.clear(editor);
    fireEvent.change(editor, {
      target: {
        value: `version: "finsim/scenario/v9"\nname: "bad"\nnetwork: "sandbox"\nseed: 1\n`,
      },
    });

    expect(screen.getByText("UNVALIDATED EDITS")).toBeInTheDocument();
    expect(screen.getByText("PENDING RE-VALIDATION")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Validate Scenario" }));

    expect(screen.getByText("INVALID (YAML)")).toBeInTheDocument();
    const alert = screen.getByRole("alert", { name: "Scenario validation errors" });
    expect(alert).toHaveTextContent("UNSUPPORTED_VERSION");
    expect(screen.getByRole("status")).toHaveTextContent("Validation failed");
  });

  it("validates custom JSON uploaded from a file and resets cleanly to the built-in fixture", async () => {
    const user = userEvent.setup();
    render(<ScenariosView mode="demo" networkId="sandbox" />);

    const jsonScenario = JSON.stringify({
      version: "finsim/scenario/v1",
      name: "uploaded-json",
      network: "sandbox",
      seed: 7,
      participants: [
        {
          id: "bank-a",
          accounts: [{ reference: "ACC-1", initialBalance: "50.00", currency: "USD" }],
        },
        {
          id: "bank-b",
          accounts: [{ reference: "ACC-2", initialBalance: "10.00", currency: "USD" }],
        },
      ],
      steps: [
        {
          step: 1,
          action: "TRANSFER",
          from: "bank-a:ACC-1",
          to: "bank-b:ACC-2",
          amount: "5.25",
          currency: "USD",
        },
      ],
    });

    const input = document.getElementById("scenario-file-upload") as HTMLInputElement;
    const file = new File([jsonScenario], "custom.json", { type: "application/json" });
    Object.defineProperty(file, "text", { value: async () => jsonScenario });
    await user.upload(input, file);

    expect(await screen.findByText("VALID (JSON)")).toBeInTheDocument();
    expect(screen.getByText("uploaded-json")).toBeInTheDocument();
    expect(screen.getByText(/USD 5\.25/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Reset Fixture" }));
    expect(screen.getByText("VALID (YAML)")).toBeInTheDocument();
    expect(screen.getByText("lost-credit-timeout-and-recovery")).toBeInTheDocument();
  });

  it("shows Live API orchestration as unsupported and supports ?tab=scenarios URL state", () => {
    expect(parseCockpitUrlState("?tab=scenarios&mode=live&network=sandbox", "demo").tab).toBe(
      "scenarios",
    );

    render(<ScenariosView mode="live" networkId="sandbox" />);
    expect(screen.getByText("UNSUPPORTED")).toBeInTheDocument();
    expect(
      screen.getByText(/Live API does not yet expose a scenario orchestration endpoint/),
    ).toBeInTheDocument();
  });
});
