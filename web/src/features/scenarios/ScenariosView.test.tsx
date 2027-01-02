// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { parseCockpitUrlState } from "@/lib/urlState";
import { ScenariosView } from "./ScenariosView";

afterEach(cleanup);

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeScenarioJson(name: string, extra: Record<string, unknown> = {}) {
  return JSON.stringify({
    version: "finsim/scenario/v1",
    name,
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
    ...extra,
  });
}

describe("ScenariosView (Phase 1)", () => {
  it("loads the built-in lost-credit fixture and enables isolated Demo execution", async () => {
    const user = userEvent.setup();
    render(<ScenariosView mode="demo" networkId="sandbox" />);

    expect(screen.getByRole("heading", { name: "Scenario Runner" })).toBeInTheDocument();
    const validationRegion = screen.getByRole("region", { name: "Validation Result" });
    expect(within(validationRegion).getByText("VALID (YAML)")).toBeInTheDocument();
    expect(within(validationRegion).getByText("lost-credit-timeout-and-recovery")).toBeInTheDocument();
    expect(within(validationRegion).getByText("fault-timeout-bank-b-credit")).toBeInTheDocument();

    const runButton = screen.getByRole("button", { name: "Run in Isolated Demo" });
    expect(runButton).toBeEnabled();
    expect(runButton).toHaveAccessibleDescription(/fresh isolated in-memory state/);

    await user.click(runButton);

    const runRegion = await screen.findByRole("region", {
      name: /Isolated Demo Run Result — lost-credit-timeout-and-recovery/,
    });
    expect(within(runRegion).getAllByText("PASS").length).toBeGreaterThanOrEqual(5);
    expect(within(runRegion).getAllByText("USD 450.00").length).toBe(2);
    expect(within(runRegion).getAllByText("USD 150.00").length).toBe(2);
    expect(within(runRegion).getByText("Assertions (8/8 passed)")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Active Demo session unchanged");

    // Editing clears the stale execution result immediately.
    fireEvent.change(screen.getByLabelText(/Scenario YAML or JSON/), {
      target: { value: makeScenarioJson("edited-after-run") },
    });
    expect(
      screen.queryByRole("region", { name: /Isolated Demo Run Result/ }),
    ).not.toBeInTheDocument();
  });

  it("runs independent replay verification and displays EQUIVALENT diff table and CLI command", async () => {
    const user = userEvent.setup();
    render(<ScenariosView mode="demo" networkId="sandbox" />);

    await user.click(screen.getByRole("button", { name: "Run & Verify Replay" }));

    const diffRegion = await screen.findByRole("region", { name: "Replay Verification Diff" });
    expect(within(diffRegion).getByText("EQUIVALENT")).toBeInTheDocument();
    expect(
      within(diffRegion).getByText(
        "finsim scenario run docs/scenarios/lost-credit-timeout-and-recovery.yaml --verify-replay",
      ),
    ).toBeInTheDocument();
    expect(within(diffRegion).getAllByText("MATCH").length).toBeGreaterThan(0);
    expect(screen.getByRole("status")).toHaveTextContent("Replay verification passed");

    // Editing clears the stale replay diff report.
    fireEvent.change(screen.getByLabelText(/Scenario YAML or JSON/), {
      target: { value: makeScenarioJson("edited-after-replay") },
    });
    expect(
      screen.queryByRole("region", { name: "Replay Verification Diff" }),
    ).not.toBeInTheDocument();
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
    expect(screen.getByRole("button", { name: "Run in Isolated Demo" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Run & Verify Replay" })).toBeDisabled();
    expect(
      screen.getByText(/Live API does not yet expose a scenario orchestration endpoint/),
    ).toBeInTheDocument();
  });

  it("refreshes NETWORK_MISMATCH warnings when active network changes while keeping custom content", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<ScenariosView mode="demo" networkId="sandbox" />);

    const customJson = makeScenarioJson("custom-net-check");
    const editor = screen.getByLabelText(/Scenario YAML or JSON/);
    fireEvent.change(editor, { target: { value: customJson } });
    await user.click(screen.getByRole("button", { name: "Validate Scenario" }));

    expect(screen.queryByText(/NETWORK_MISMATCH/)).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("0 warnings");

    rerender(<ScenariosView mode="demo" networkId="fednow" />);

    expect(await screen.findByText(/NETWORK_MISMATCH/)).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("1 warning");
    expect(editor).toHaveValue(customJson);

    rerender(<ScenariosView mode="demo" networkId="sandbox" />);
    expect(screen.queryByText(/NETWORK_MISMATCH/)).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("0 warnings");
  });

  it("clears scenario-specific capability rows and stale success announcements on unvalidated edits", async () => {
    const user = userEvent.setup();
    render(<ScenariosView mode="demo" networkId="sandbox" />);

    const withClock = makeScenarioJson("clock-scenario", {
      startTime: "2026-01-01T00:00:00Z",
      steps: [{ step: 1, action: "ADVANCE_TIME", advanceBy: "PT5M" }],
    });
    const editor = screen.getByLabelText(/Scenario YAML or JSON/);
    fireEvent.change(editor, { target: { value: withClock } });
    await user.click(screen.getByRole("button", { name: "Validate Scenario" }));

    expect(
      screen.getByText("Virtual clock steps (startTime / ADVANCE_TIME)"),
    ).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Validated Custom input");

    fireEvent.change(editor, { target: { value: makeScenarioJson("no-clock-edit") } });
    expect(
      screen.queryByText("Virtual clock steps (startTime / ADVANCE_TIME)"),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("status")).not.toHaveTextContent("Validated Custom input");
    expect(screen.getByRole("status")).toHaveTextContent("Select Validate Scenario");
  });

  it("ignores a delayed upload after the user explicitly changes the input format", async () => {
    const user = userEvent.setup();
    render(<ScenariosView mode="demo" networkId="sandbox" />);

    const input = document.getElementById("scenario-file-upload") as HTMLInputElement;
    const formatSelect = screen.getByLabelText("Input Format");
    const deferred = createDeferred<string>();
    const file = new File(["yaml"], "slow.yaml", { type: "text/yaml" });
    Object.defineProperty(file, "text", { value: () => deferred.promise });

    await user.upload(input, file);
    await user.selectOptions(formatSelect, "json");

    expect(formatSelect).toHaveValue("json");
    expect(screen.getByText("UNVALIDATED EDITS")).toBeInTheDocument();

    await act(async () => {
      deferred.resolve('version: "finsim/scenario/v1"\nname: "stale-yaml"\n');
      await deferred.promise;
    });

    expect(formatSelect).toHaveValue("json");
    expect(screen.getByText("UNVALIDATED EDITS")).toBeInTheDocument();
    expect(screen.queryByText("stale-yaml")).not.toBeInTheDocument();
  });

  it("ignores delayed file uploads after manual edits, newer uploads, or fixture resets", async () => {
    const user = userEvent.setup();
    render(<ScenariosView mode="demo" networkId="sandbox" />);

    const input = document.getElementById("scenario-file-upload") as HTMLInputElement;
    const editor = screen.getByLabelText(/Scenario YAML or JSON/);

    // 1. Delayed upload followed by manual edit
    const d1 = createDeferred<string>();
    const file1 = new File(["placeholder"], "first.json", { type: "application/json" });
    Object.defineProperty(file1, "text", { value: () => d1.promise });
    await user.upload(input, file1);

    fireEvent.change(editor, { target: { value: "manual-edit-wins" } });
    await act(async () => {
      d1.resolve(makeScenarioJson("stale-file-1"));
      await d1.promise;
    });
    expect(editor).toHaveValue("manual-edit-wins");

    // 2. Overlapping uploads: newer selection resolves first and wins
    const dOld = createDeferred<string>();
    const dNew = createDeferred<string>();
    const oldFile = new File(["old"], "old.json", { type: "application/json" });
    const newFile = new File(["new"], "new.json", { type: "application/json" });
    Object.defineProperty(oldFile, "text", { value: () => dOld.promise });
    Object.defineProperty(newFile, "text", { value: () => dNew.promise });
    await user.upload(input, oldFile);
    await user.upload(input, newFile);

    await act(async () => {
      dNew.resolve(makeScenarioJson("newer-upload"));
      await dNew.promise;
    });
    expect(await screen.findByText("newer-upload")).toBeInTheDocument();

    await act(async () => {
      dOld.resolve(makeScenarioJson("older-upload"));
      await dOld.promise;
    });
    expect(screen.getByText("newer-upload")).toBeInTheDocument();
    expect(screen.queryByText("older-upload")).not.toBeInTheDocument();

    // 3. Delayed failed upload followed by fixture reset must not show stale error or overwrite
    const dReset = createDeferred<string>();
    const resetFile = new File(["reset"], "slow-fail.json", { type: "application/json" });
    Object.defineProperty(resetFile, "text", { value: () => dReset.promise });
    await user.upload(input, resetFile);
    await user.click(screen.getByRole("button", { name: "Reset Fixture" }));

    await act(async () => {
      dReset.reject(new Error("read failed"));
      await dReset.promise.catch(() => {});
    });
    const validationRegion = screen.getByRole("region", { name: "Validation Result" });
    expect(within(validationRegion).getByText("lost-credit-timeout-and-recovery")).toBeInTheDocument();
    expect(screen.queryByText(/Could not read file/)).not.toBeInTheDocument();
  });
});
