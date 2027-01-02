import { describe, expect, it } from "vitest";
import bundledLostCreditYaml from "./fixtures/lost-credit-timeout-and-recovery.yaml?raw";
import {
  createJavaRandomStream,
  deriveDeterministicStepId,
  runScenarioIsolated,
} from "./scenarioExecutor";
import { parseScenario } from "./scenarioParser";

function mustParse(raw: string, format: "yaml" | "json" = "json") {
  const result = parseScenario(raw, { format });
  if (!result.valid) {
    throw new Error(`Expected valid scenario, got: ${JSON.stringify(result.issues)}`);
  }
  return result.scenario;
}

describe("scenarioExecutor (isolated Demo Phase 2)", () => {
  it("matches Java DeterministicIdGenerator SHA-256 test vector without node:crypto", () => {
    expect(deriveDeterministicStepId("424242", 7)).toBe("1aebcef68def2effcf84dd41142dc0ba");
  });

  it("matches Java DeterministicRandom 48-bit LCG probability vectors", () => {
    const stream = createJavaRandomStream("424242");
    expect(stream()).toBeCloseTo(0.3598786908, 9);

    // Explicit rule seed vs scenario-seed fallback & independent streams
    const scenario = mustParse(
      JSON.stringify({
        version: "finsim/scenario/v1",
        name: "java-prng-fault-streams",
        network: "sandbox",
        seed: 424242,
        participants: [
          { id: "bank-a", accounts: [{ reference: "ACC-1", initialBalance: "100.00", currency: "USD" }] },
          { id: "bank-b", accounts: [{ reference: "ACC-2", initialBalance: "0.00", currency: "USD" }] },
        ],
        faultRules: [
          // First draw for seed 424242 is ~0.3599, so probability 0.25 MUST skip (unlike Mulberry32).
          { id: "prob-skip", target: "bank-b", stage: "CREDIT", type: "TIMEOUT", probability: "0.25" },
          // Independent stream with explicit seed still evaluates from its own initial state.
          { id: "prob-hit", target: "bank-a", stage: "DEBIT", type: "TIMEOUT", probability: "0.50", seed: 424242 },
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
      }),
    );

    const run = runScenarioIsolated(scenario);
    expect(run.passed).toBe(true);
    expect(run.trace.some((e) => e.kind === "FAULT_INJECTED" && e.faultId === "prob-hit")).toBe(true);
    expect(run.trace.some((e) => e.kind === "FAULT_INJECTED" && e.faultId === "prob-skip")).toBe(false);

    // Scenario-seed fallback with probability 0.25 skips the credit fault cleanly.
    const creditOnly = mustParse(
      JSON.stringify({
        version: "finsim/scenario/v1",
        name: "java-prng-skip",
        network: "sandbox",
        seed: 424242,
        participants: [
          { id: "bank-a", accounts: [{ reference: "ACC-1", initialBalance: "100.00", currency: "USD" }] },
          { id: "bank-b", accounts: [{ reference: "ACC-2", initialBalance: "0.00", currency: "USD" }] },
        ],
        faultRules: [
          { id: "prob-skip", target: "bank-b", stage: "CREDIT", type: "TIMEOUT", probability: "0.25" },
        ],
        steps: [
          {
            step: 1,
            action: "TRANSFER",
            from: "bank-a:ACC-1",
            to: "bank-b:ACC-2",
            amount: "10.00",
            currency: "USD",
            expectedState: "COMPLETED",
          },
        ],
      }),
    );
    const skipRun = runScenarioIsolated(creditOnly);
    expect(skipRun.passed).toBe(true);
    expect(skipRun.trace.some((e) => e.kind === "FAULT_INJECTED")).toBe(false);

    // Repeated evaluation with the same rule advances the stream deterministically.
    const repeatStream = createJavaRandomStream("424242");
    const first = repeatStream();
    const second = repeatStream();
    expect(second).not.toBe(first);
  });

  it("executes lost-credit-timeout-and-recovery end-to-end with TraceNormalizer-ready fields", () => {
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

    const outbound = run.trace.filter((e) => e.kind === "OUTBOUND_CALL");
    expect(outbound.every((e) => e.httpMethod !== null && e.requestPath !== null)).toBe(true);
    expect(outbound.some((e) => e.httpMethod === "POST" && e.requestPath === "/finsim/v1/payments")).toBe(true);
    expect(
      outbound.some(
        (e) =>
          e.httpMethod === "GET" &&
          e.requestPath === "/finsim/v1/payments/tx-scenario-001?leg=CREDIT",
      ),
    ).toBe(true);
    expect(run.trace.some((e) => e.kind === "FAULT_INJECTED" && e.faultId === "fault-timeout-bank-b-credit")).toBe(true);
  });

  it("queries completed reversal (<txId>-rev) before resending after lost reversal ack", () => {
    const scenario = mustParse(
      JSON.stringify({
        version: "finsim/scenario/v1",
        name: "reversal-query-completed",
        network: "sandbox",
        seed: 101,
        participants: [
          { id: "bank-a", accounts: [{ reference: "ACC-1", initialBalance: "100.00", currency: "USD" }] },
          { id: "bank-b", accounts: [{ reference: "ACC-2", initialBalance: "0.00", currency: "USD", closed: true }] },
        ],
        faultRules: [
          {
            id: "lost-rev-ack",
            target: "bank-a",
            stage: "REVERSAL",
            type: "TIMEOUT",
            behavior: "RESPONSE_LOST_AFTER_PROCESSING",
            times: 2,
          },
        ],
        steps: [
          {
            step: 1,
            action: "TRANSFER",
            transactionId: "tx-rev-1",
            from: "bank-a:ACC-1",
            to: "bank-b:ACC-2",
            amount: "40.00",
            currency: "USD",
            expectedState: "UNKNOWN",
            expectedPendingAction: "REVERSE_DEBIT",
          },
          {
            step: 2,
            action: "RESOLVE",
            transactionId: "tx-rev-1",
            expectedState: "REJECTED",
            expectedPendingAction: "NONE",
            expectedReasonCode: "AC04",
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
    expect(
      run.trace.some(
        (e) =>
          e.kind === "OUTBOUND_CALL" &&
          e.stage === "query_reversal" &&
          e.requestPath === "/finsim/v1/payments/tx-rev-1-rev?leg=CREDIT",
      ),
    ).toBe(true);
    // Reversal POST sent only once (during step 1), never resent in step 2.
    const reversalPosts = run.trace.filter(
      (e) => e.kind === "OUTBOUND_CALL" && e.stage === "resolve_reversal" && e.httpMethod === "POST",
    );
    expect(reversalPosts).toHaveLength(1);
  });

  it("handles absent, inconclusive, and rejected reversal-query outcomes safely", () => {
    // Absent reversal (BEFORE_PROCESSING timeout on step 1, times: 1) => safe resend completes reversal.
    const absentRev = mustParse(
      JSON.stringify({
        version: "finsim/scenario/v1",
        name: "reversal-query-absent",
        network: "sandbox",
        seed: 102,
        participants: [
          { id: "bank-a", accounts: [{ reference: "ACC-1", initialBalance: "100.00", currency: "USD" }] },
          { id: "bank-b", accounts: [{ reference: "ACC-2", initialBalance: "0.00", currency: "USD", closed: true }] },
        ],
        faultRules: [
          {
            id: "drop-rev-once",
            target: "bank-a",
            stage: "REVERSAL",
            type: "TIMEOUT",
            behavior: "BEFORE_PROCESSING",
            times: 1,
          },
        ],
        steps: [
          {
            step: 1,
            action: "TRANSFER",
            transactionId: "tx-rev-abs",
            from: "bank-a:ACC-1",
            to: "bank-b:ACC-2",
            amount: "25.00",
            currency: "USD",
            expectedState: "UNKNOWN",
            expectedPendingAction: "REVERSE_DEBIT",
          },
          {
            step: 2,
            action: "RESOLVE",
            transactionId: "tx-rev-abs",
            expectedState: "REJECTED",
            expectedPendingAction: "NONE",
            expectedReasonCode: "AC04",
          },
        ],
        assertions: {
          balances: [{ account: "bank-a:ACC-1", expectedBalance: "100.00" }],
        },
      }),
    );
    expect(runScenarioIsolated(absentRev).passed).toBe(true);

    // Inconclusive query_reversal via internal status-query seam keeps UNKNOWN / REVERSE_DEBIT without resending.
    const inconclusiveRev = mustParse(
      JSON.stringify({
        version: "finsim/scenario/v1",
        name: "reversal-query-inconclusive",
        network: "sandbox",
        seed: 103,
        participants: [
          { id: "bank-a", accounts: [{ reference: "ACC-1", initialBalance: "100.00", currency: "USD" }] },
          { id: "bank-b", accounts: [{ reference: "ACC-2", initialBalance: "0.00", currency: "USD", closed: true }] },
        ],
        faultRules: [
          { id: "lost-rev", target: "bank-a", stage: "REVERSAL", type: "TIMEOUT", times: 1 },
        ],
        steps: [
          {
            step: 1,
            action: "TRANSFER",
            transactionId: "tx-rev-inc",
            from: "bank-a:ACC-1",
            to: "bank-b:ACC-2",
            amount: "25.00",
            currency: "USD",
            expectedState: "UNKNOWN",
            expectedPendingAction: "REVERSE_DEBIT",
          },
          {
            step: 2,
            action: "RESOLVE",
            transactionId: "tx-rev-inc",
            expectedState: "UNKNOWN",
            expectedPendingAction: "REVERSE_DEBIT",
          },
        ],
      }),
    );
    const incRun = runScenarioIsolated(inconclusiveRev, {
      queryLegStatus: (_inst, legTxId, _dir, defaultLookup) =>
        legTxId === "tx-rev-inc-rev"
          ? { inconclusive: true, record: null }
          : { inconclusive: false, record: defaultLookup() },
    });
    expect(incRun.passed).toBe(true);
    expect(incRun.steps[1].needsManualReview).toBe(false);
    expect(
      incRun.trace.filter(
        (e) => e.kind === "OUTBOUND_CALL" && e.stage === "resolve_reversal" && e.httpMethod === "POST",
      ),
    ).toHaveLength(1);

    // Rejected query_reversal via internal status-query seam retains UNKNOWN / REVERSE_DEBIT with needsManualReview=true.
    const rejectedQueryRun = runScenarioIsolated(inconclusiveRev, {
      queryLegStatus: (_inst, legTxId, _dir, defaultLookup) =>
        legTxId === "tx-rev-inc-rev"
          ? {
              inconclusive: false,
              record: {
                transactionId: legTxId,
                direction: "CREDIT",
                status: "REJECTED",
                reasonCode: "AC04",
                participantReference: "sim-bank-a-rej",
                provenance: "SYNTHETIC",
              },
            }
          : { inconclusive: false, record: defaultLookup() },
    });
    expect(rejectedQueryRun.passed).toBe(true);
    expect(rejectedQueryRun.steps[1].needsManualReview).toBe(true);
    expect(
      rejectedQueryRun.trace.filter(
        (e) => e.kind === "OUTBOUND_CALL" && e.stage === "resolve_reversal" && e.httpMethod === "POST",
      ),
    ).toHaveLength(1);

    // Normal closed-destination reversal succeeds cleanly without manual review.
    const normalRev = mustParse(
      JSON.stringify({
        version: "finsim/scenario/v1",
        name: "reversal-normal-complete",
        network: "sandbox",
        seed: 104,
        participants: [
          { id: "bank-a", accounts: [{ reference: "ACC-1", initialBalance: "100.00", currency: "USD" }] },
          { id: "bank-b", accounts: [{ reference: "ACC-2", initialBalance: "0.00", currency: "USD", closed: true }] },
        ],
        steps: [
          {
            step: 1,
            action: "TRANSFER",
            transactionId: "tx-rev-ok",
            from: "bank-a:ACC-1",
            to: "bank-b:ACC-2",
            amount: "25.00",
            currency: "USD",
            expectedState: "REJECTED",
            expectedReasonCode: "AC04",
          },
        ],
      }),
    );
    const revOkRun = runScenarioIsolated(normalRev);
    expect(revOkRun.passed).toBe(true);
    expect(revOkRun.steps[0].needsManualReview).toBe(false);
  });

  it("preserves nanosecond virtual clock precision across sub-millisecond and fractional steps", () => {
    const scenario = mustParse(
      JSON.stringify({
        version: "finsim/scenario/v1",
        name: "nano-clock",
        network: "sandbox",
        seed: 1,
        startTime: "2026-01-01T00:00:00Z",
        participants: [
          { id: "bank-a", accounts: [{ reference: "ACC-1", initialBalance: "10.00", currency: "USD" }] },
        ],
        steps: [
          { step: 1, action: "ADVANCE_TIME", advanceBy: "PT0.000000001S" },
          { step: 2, action: "ADVANCE_TIME", advanceBy: "PT0.000000004S" },
          { step: 3, action: "ADVANCE_TIME", advanceTo: "2026-01-01T00:00:00.123456789Z" },
        ],
      }),
    );

    const run = runScenarioIsolated(scenario);
    expect(run.passed).toBe(true);
    const timeEvents = run.trace.filter((e) => e.kind === "TIME_ADVANCED");
    expect(timeEvents.map((e) => e.virtualAt)).toEqual([
      "2026-01-01T00:00:00.000000001Z",
      "2026-01-01T00:00:00.000000005Z",
      "2026-01-01T00:00:00.123456789Z",
    ]);
    expect(run.finalVirtualTime).toBe("2026-01-01T00:00:00.123456789Z");

    // Canonical Java Instant.toString() (0/3/6/9 digits) and Duration.toString() (e.g. PT60S -> PT1M).
    const canonicalClock = mustParse(
      JSON.stringify({
        version: "finsim/scenario/v1",
        name: "canonical-clock-formatting",
        network: "sandbox",
        seed: 1,
        participants: [
          { id: "bank-a", accounts: [{ reference: "ACC-1", initialBalance: "10.00", currency: "USD" }] },
        ],
        steps: [
          { step: 1, action: "ADVANCE_TIME", advanceBy: "PT0.1S" },
          { step: 2, action: "ADVANCE_TIME", advanceBy: "PT0.000001S" },
          { step: 3, action: "ADVANCE_TIME", advanceBy: "PT60S" },
          { step: 4, action: "ADVANCE_TIME", advanceTo: "1970-01-01T00:01:00.200000000Z" },
        ],
      }),
    );
    const canonRun = runScenarioIsolated(canonicalClock);
    expect(canonRun.passed).toBe(true);
    const canonEvents = canonRun.trace.filter((e) => e.kind === "TIME_ADVANCED");
    expect(canonEvents.map((e) => e.virtualAt)).toEqual([
      "1970-01-01T00:00:00.100Z",
      "1970-01-01T00:00:00.100001Z",
      "1970-01-01T00:01:00.100001Z",
      "1970-01-01T00:01:00.200Z",
    ]);
    expect(canonEvents[2].request).toMatchObject({ advanceBy: "PT1M" });
    expect(canonEvents[3].request).toMatchObject({ advanceTo: "1970-01-01T00:01:00.200Z" });
  });

  it("is deterministic across repeated isolated runs and preserves exact 8-decimal precision", () => {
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

    const run1 = runScenarioIsolated(scenario);
    const run2 = runScenarioIsolated(scenario);
    expect(run1).toEqual(run2);
    expect(run1.passed).toBe(true);
    expect(run1.balances.find((b) => b.account === "bank-a:ACC-1")?.actualBalance).toBe("99.87654322");
    expect(run1.balances.find((b) => b.account === "bank-b:ACC-2")?.actualBalance).toBe("0.12345678");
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

    expect(runScenarioIsolated(scenario).passed).toBe(true);
  });

  it("applies DUPLICATE_DELIVERY idempotently with FAULT_INJECTED -> 1st -> 2nd trace order", () => {
    const scenario = mustParse(
      JSON.stringify({
        version: "finsim/scenario/v1",
        name: "dup-delivery-order",
        network: "sandbox",
        seed: 7,
        participants: [
          { id: "bank-a", accounts: [{ reference: "ACC-1", initialBalance: "50.00", currency: "USD" }] },
          { id: "bank-b", accounts: [{ reference: "ACC-2", initialBalance: "10.00", currency: "USD" }] },
        ],
        faultRules: [
          { id: "dup-credit", target: "bank-b", stage: "CREDIT", type: "DUPLICATE_DELIVERY", times: 1 },
        ],
        steps: [
          {
            step: 1,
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
            mustIncludeEvents: [{ kind: "FAULT_INJECTED", faultId: "dup-credit" }],
          },
        },
      }),
    );

    const run = runScenarioIsolated(scenario);
    expect(run.passed).toBe(true);
    const creditEvents = run.trace.filter(
      (e) =>
        e.stage === "credit_destination" &&
        (e.kind === "FAULT_INJECTED" || e.kind === "OUTBOUND_CALL"),
    );
    expect(creditEvents.map((e) => e.kind)).toEqual([
      "FAULT_INJECTED",
      "OUTBOUND_CALL",
      "OUTBOUND_CALL",
    ]);
    expect(creditEvents[1].attempt).toBe(1);
    expect(creditEvents[2].attempt).toBe(2);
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

  it("does not evaluate payment fault rules during status queries (wildcard TIMEOUT times: 2)", () => {
    const scenario = mustParse(
      JSON.stringify({
        version: "finsim/scenario/v1",
        name: "wildcard-timeout-query-parity",
        network: "sandbox",
        seed: 424242,
        participants: [
          { id: "bank-a", accounts: [{ reference: "ACC-1", initialBalance: "500.00", currency: "USD" }] },
          { id: "bank-b", accounts: [{ reference: "ACC-2", initialBalance: "100.00", currency: "USD" }] },
        ],
        faultRules: [
          {
            id: "loss",
            target: "bank-b",
            type: "TIMEOUT",
            behavior: "RESPONSE_LOST_AFTER_PROCESSING",
            times: 2,
          },
        ],
        steps: [
          {
            step: 1,
            action: "TRANSFER",
            transactionId: "tx-wc-1",
            from: "bank-a:ACC-1",
            to: "bank-b:ACC-2",
            amount: "50.00",
            currency: "USD",
            expectedState: "UNKNOWN",
            expectedPendingAction: "RETRY_CREDIT",
          },
          {
            step: 2,
            action: "RESOLVE",
            transactionId: "tx-wc-1",
            expectedState: "COMPLETED",
            expectedPendingAction: "NONE",
          },
        ],
        assertions: {
          balances: [
            { account: "bank-a:ACC-1", expectedBalance: "450.00" },
            { account: "bank-b:ACC-2", expectedBalance: "150.00" },
          ],
        },
      }),
    );

    const run = runScenarioIsolated(scenario);
    expect(run.passed).toBe(true);
    expect(run.trace.filter((e) => e.kind === "FAULT_INJECTED" && e.stage === "query_credit")).toHaveLength(0);
  });

  it("supports fault probabilities with more than 8 fractional digits and matches Java trace shapes", () => {
    const scenario = mustParse(
      JSON.stringify({
        version: "finsim/scenario/v1",
        name: "prob-precision-and-trace-shape",
        network: "sandbox",
        seed: 424242,
        participants: [
          { id: "bank-a", accounts: [{ reference: "ACC-1", initialBalance: "100.00", currency: "USD" }] },
          { id: "bank-b", accounts: [{ reference: "ACC-2", initialBalance: "0.00", currency: "USD", closed: true }] },
        ],
        faultRules: [
          {
            id: "fine-prob",
            target: "bank-b",
            stage: "CREDIT",
            type: "TIMEOUT",
            probability: "0.123456789",
          },
        ],
        steps: [
          {
            step: 1,
            action: "TRANSFER",
            transactionId: "tx-shape-1",
            from: "bank-a:ACC-1",
            to: "bank-b:ACC-2",
            amount: "10.00",
            currency: "USD",
            expectedState: "REJECTED",
            expectedReasonCode: "AC04",
          },
        ],
      }),
    );

    const run = runScenarioIsolated(scenario);
    expect(run.passed).toBe(true);

    // Java TraceEvent.stage(...) and stateChange(...) leave target null.
    const lifecycleEvents = run.trace.filter(
      (e) => e.kind === "STAGE" || e.kind === "STATE_CHANGE",
    );
    expect(lifecycleEvents.every((e) => e.target === null)).toBe(true);

    // Java LegDispatchResult.rejected(...) omits participantReference.
    const debitPost = run.trace.find(
      (e) => e.kind === "OUTBOUND_CALL" && e.stage === "debit_source",
    );
    expect(debitPost?.request).toMatchObject({ provenance: "SYNTHETIC" });

    const rejectedCredit = run.trace.find(
      (e) => e.kind === "OUTBOUND_CALL" && e.stage === "credit_destination",
    );
    expect(rejectedCredit?.request).toMatchObject({ provenance: "SYNTHETIC" });
    expect(rejectedCredit?.response).not.toHaveProperty("participantReference");
    expect(rejectedCredit?.response).toMatchObject({ status: "REJECTED", reasonCode: "AC04" });

    const reversalPost = run.trace.find(
      (e) => e.kind === "OUTBOUND_CALL" && e.stage === "resolve_reversal",
    );
    expect(reversalPost?.request).toMatchObject({ provenance: "SYNTHETIC" });

    // Java successful status response omits reasonCode.
    const lostCredit = mustParse(bundledLostCreditYaml, "yaml");
    const lostCreditRun = runScenarioIsolated(lostCredit);
    const creditStatus = lostCreditRun.trace.find(
      (e) => e.kind === "OUTBOUND_CALL" && e.stage === "query_credit",
    );
    expect(creditStatus?.response).toMatchObject({ status: "COMPLETED" });
    expect(creditStatus?.response).not.toHaveProperty("reasonCode");
  });
});
