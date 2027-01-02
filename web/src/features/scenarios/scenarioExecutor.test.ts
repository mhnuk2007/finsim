import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import bundledLostCreditYaml from "./fixtures/lost-credit-timeout-and-recovery.yaml?raw";
import { deriveDeterministicStepId, runScenarioIsolated } from "./scenarioExecutor";
import { parseScenario } from "./scenarioParser";

function mustParse(raw: string, format: "yaml" | "json" = "json") {
  const result = parseScenario(raw, { format });
  if (!result.valid) {
    throw new Error(`Expected valid scenario, got: ${JSON.stringify(result.issues)}`);
  }
  return result.scenario;
}

describe("scenarioExecutor (isolated Demo Phase 2)", () => {
  it("matches Java DeterministicIdGenerator SHA-256 derivation exactly", () => {
    const expected = createHash("sha256")
      .update("finsim:scenario:v1:424242:7", "utf8")
      .digest("hex")
      .slice(0, 32);
    expect(deriveDeterministicStepId("424242", 7)).toBe(expected);
  });

  it("executes lost-credit-timeout-and-recovery end-to-end with exact balances and trace assertions", () => {
    const scenario = mustParse(bundledLostCreditYaml, "yaml");
    const run = runScenarioIsolated(scenario);

    expect(run.passed).toBe(true);
    expect(run.failures).toEqual([]);
    expect(run.steps).toHaveLength(2);
    expect(run.steps[0]).toMatchObject({
      step: 1,
      action: "TRANSFER",
      transactionId: "tx-scenario-001",
      state: "UNKNOWN",
      pendingAction: "RETRY_CREDIT",
      passed: true,
    });
    expect(run.steps[1]).toMatchObject({
      step: 2,
      action: "RESOLVE",
      transactionId: "tx-scenario-001",
      state: "COMPLETED",
      pendingAction: "NONE",
      passed: true,
    });
    expect(run.balances.find((b) => b.account === "bank-a:ACC-1")?.actualBalance).toBe("450.00");
    expect(run.balances.find((b) => b.account === "bank-b:ACC-2")?.actualBalance).toBe("150.00");
    expect(run.trace.some((e) => e.kind === "FAULT_INJECTED" && e.faultId === "fault-timeout-bank-b-credit")).toBe(true);
  });

  it("is deterministic across repeated isolated runs without cross-run state leakage", () => {
    const scenario = mustParse(bundledLostCreditYaml, "yaml");
    const run1 = runScenarioIsolated(scenario);
    const run2 = runScenarioIsolated(scenario);
    expect(run1).toEqual(run2);
  });

  it("preserves exact 8-decimal bigint precision without floating-point drift", () => {
    const scenario = mustParse(
      JSON.stringify({
        version: "finsim/scenario/v1",
        name: "precision-8-decimals",
        network: "sandbox",
        seed: 99,
        participants: [
          { id: "bank-a", accounts: [{ reference: "ACC-1", initialBalance: "100.00000000", currency: "USD" }] },
          { id: "bank-b", accounts: [{ reference: "ACC-2", initialBalance: "0.00000000", currency: "USD" }] },
        ],
        steps: [
          {
            step: 1,
            action: "TRANSFER",
            from: "bank-a:ACC-1",
            to: "bank-b:ACC-2",
            amount: "0.12345678",
            currency: "USD",
            expectedState: "COMPLETED",
          },
        ],
        assertions: {
          balances: [
            { account: "bank-a:ACC-1", expectedBalance: "99.87654322" },
            { account: "bank-b:ACC-2", expectedBalance: "0.12345678" },
          ],
        },
      }),
    );

    const run = runScenarioIsolated(scenario);
    expect(run.passed).toBe(true);
    expect(run.steps[0].transactionId).toBe(deriveDeterministicStepId("99", 1));
    expect(run.balances.find((b) => b.account === "bank-a:ACC-1")?.actualBalance).toBe("99.87654322");
    expect(run.balances.find((b) => b.account === "bank-b:ACC-2")?.actualBalance).toBe("0.12345678");
  });

  it("reverses debit on closed destination account (AC04) and records AM04 on insufficient funds", () => {
    const scenario = mustParse(
      JSON.stringify({
        version: "finsim/scenario/v1",
        name: "rejections",
        network: "sandbox",
        seed: 12,
        participants: [
          { id: "bank-a", accounts: [{ reference: "ACC-1", initialBalance: "100.00", currency: "USD" }] },
          { id: "bank-b", accounts: [{ reference: "ACC-2", initialBalance: "0.00", currency: "USD", closed: true }] },
        ],
        steps: [
          {
            step: 1,
            action: "TRANSFER",
            from: "bank-a:ACC-1",
            to: "bank-b:ACC-2",
            amount: "40.00",
            currency: "USD",
            expectedState: "REJECTED",
            expectedReasonCode: "AC04",
          },
          {
            step: 2,
            action: "TRANSFER",
            from: "bank-a:ACC-1",
            to: "bank-b:ACC-2",
            amount: "200.00",
            currency: "USD",
            expectedState: "REJECTED",
            expectedReasonCode: "AM04",
          },
        ],
        assertions: {
          balances: [
            { account: "bank-a:ACC-1", expectedBalance: "100.00" },
            { account: "bank-b:ACC-2", expectedBalance: "0.00" },
          ],
        },
      }),
    );

    const run = runScenarioIsolated(scenario);
    expect(run.passed).toBe(true);
  });

  it("applies DUPLICATE_DELIVERY idempotently and steps virtual clock on ADVANCE_TIME", () => {
    const scenario = mustParse(
      JSON.stringify({
        version: "finsim/scenario/v1",
        name: "dup-and-clock",
        network: "sandbox",
        seed: 7,
        startTime: "2026-01-01T00:00:00Z",
        participants: [
          { id: "bank-a", accounts: [{ reference: "ACC-1", initialBalance: "50.00", currency: "USD" }] },
          { id: "bank-b", accounts: [{ reference: "ACC-2", initialBalance: "10.00", currency: "USD" }] },
        ],
        faultRules: [
          { id: "dup-credit", target: "bank-b", stage: "CREDIT", type: "DUPLICATE_DELIVERY", times: 1 },
        ],
        steps: [
          { step: 1, action: "ADVANCE_TIME", advanceBy: "PT15M" },
          {
            step: 2,
            action: "TRANSFER",
            from: "bank-a:ACC-1",
            to: "bank-b:ACC-2",
            amount: "10.00",
            currency: "USD",
            expectedState: "COMPLETED",
          },
        ],
        assertions: {
          balances: [
            { account: "bank-a:ACC-1", expectedBalance: "40.00" },
            { account: "bank-b:ACC-2", expectedBalance: "20.00" },
          ],
          trace: {
            mustIncludeEvents: [
              { kind: "TIME_ADVANCED" },
              { kind: "FAULT_INJECTED", faultId: "dup-credit" },
            ],
          },
        },
      }),
    );

    const run = runScenarioIsolated(scenario);
    expect(run.passed).toBe(true);
    expect(run.finalVirtualTime).toBe("2026-01-01T00:15:00.000Z");
    const creditCalls = run.trace.filter(
      (e) => e.kind === "OUTBOUND_CALL" && e.stage === "credit_destination",
    );
    expect(creditCalls).toHaveLength(2);
  });

  it("reports assertion mismatches clearly instead of throwing", () => {
    const scenario = mustParse(
      JSON.stringify({
        version: "finsim/scenario/v1",
        name: "failing-assertions",
        network: "sandbox",
        seed: 5,
        participants: [
          { id: "bank-a", accounts: [{ reference: "ACC-1", initialBalance: "50.00", currency: "USD" }] },
          { id: "bank-b", accounts: [{ reference: "ACC-2", initialBalance: "0.00", currency: "USD" }] },
        ],
        steps: [
          {
            step: 1,
            action: "TRANSFER",
            from: "bank-a:ACC-1",
            to: "bank-b:ACC-2",
            amount: "10.00",
            currency: "USD",
            expectedState: "UNKNOWN",
          },
        ],
        assertions: {
          balances: [{ account: "bank-b:ACC-2", expectedBalance: "99.00" }],
        },
      }),
    );

    const run = runScenarioIsolated(scenario);
    expect(run.passed).toBe(false);
    expect(run.failures).toHaveLength(2);
    expect(run.steps[0].passed).toBe(false);
  });
});
