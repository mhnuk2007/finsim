import { describe, expect, it } from "vitest";
import type { AtmConfig } from "../types";
import {
  buildAtmViewModel,
  createInitialAtmState,
  resolveAtmWithdrawal,
  stepAtmSimulation,
} from "./atmEngine";

function baseConfig(overrides: Partial<AtmConfig> = {}): AtmConfig {
  return {
    sourceInstitution: "bank-a",
    sourceAccount: "ACC-1",
    terminalId: "atm-01",
    amount: "200.00",
    currency: "USD",
    scenarioId: "mechanical-jam",
    queryResolution: "LEG_NOT_FOUND",
    seed: "seed-179",
    speed: "normal",
    ...overrides,
  };
}

function runToPause(config: AtmConfig) {
  let s = createInitialAtmState(config);
  for (let i = 0; i < 12; i++) {
    const next = stepAtmSimulation(s);
    if (next === s) break;
    s = next;
  }
  return s;
}

describe("atmEngine (Phase 1)", () => {
  it("runs the primary USD 200 withdrawal / USD 80 dispensed / USD 120 compensated scenario", () => {
    const finalState = runToPause(baseConfig({ scenarioId: "mechanical-jam" }));
    const vm = buildAtmViewModel(finalState, false);

    expect(vm.state).toBe("COMPLETED");
    expect(vm.pendingAction).toBe("NONE");
    expect(vm.needsManualReview).toBe(false);
    expect(vm.reconciliation.requestedAmount).toBe("200.00");
    expect(vm.reconciliation.dispensedAmount).toBe("80.00");
    expect(vm.reconciliation.unfulfilledAmount).toBe("120.00");
    expect(vm.reconciliation.compensatingCreditDisplay).toBe("+$120.00");
    expect(vm.reconciliation.reversalOf).toBeNull();
    expect(vm.reconciliation.finalCustomerImpactDisplay).toBe("-$80.00");
    expect(vm.reconciliation.conservationValid).toBe(true);
    expect(vm.reconciliation.conservationEquation).toBe("200.00 = 80.00 + 120.00");
    expect(vm.transactionId.length).toBeLessThanOrEqual(60);
    expect(vm.reconciliation.adjustmentTransactionId).toBe(`${vm.transactionId}-adj`);
    expect(vm.reconciliation.adjustmentIdempotencyKey).toBe(
      `finsim:adjustment:${vm.transactionId}:reversal`,
    );

    const twenty = vm.cassettes.find((c) => c.denomination === "$20.00");
    expect(twenty?.dispensedCount).toBe(4);
    expect(twenty?.remainingCount).toBe(16);
    expect(vm.dispensedNotes).toHaveLength(4);
    expect(vm.timeline.some((e) => e.stage === "DISPENSING" && e.localOnly)).toBe(true);
    expect(vm.traceEvents.length).toBeGreaterThanOrEqual(4);
  });

  it("produces identical deterministic transaction IDs and outcomes for the same seed", () => {
    const a = runToPause(baseConfig({ seed: "repro-99" }));
    const b = runToPause(baseConfig({ seed: "repro-99" }));
    const c = runToPause(baseConfig({ seed: "repro-100" }));
    expect(a.transactionId).toBe(b.transactionId);
    expect(a.transactionId).not.toBe(c.transactionId);
    expect(a.dispensedMinor).toBe(b.dispensedMinor);
  });

  it("handles clean dispense with no compensating credit", () => {
    const vm = buildAtmViewModel(runToPause(baseConfig({ scenarioId: "clean-dispense" })), false);
    expect(vm.state).toBe("COMPLETED");
    expect(vm.reconciliation.dispensedAmount).toBe("200.00");
    expect(vm.reconciliation.unfulfilledAmount).toBe("0.00");
    expect(vm.reconciliation.compensatingCreditPosted).toBe(false);
    expect(vm.reconciliation.finalCustomerImpactDisplay).toBe("-$200.00");
  });

  it("handles pre-dispense failure with full $200 credit and REJECTED state", () => {
    const vm = buildAtmViewModel(
      runToPause(baseConfig({ scenarioId: "pre-dispense-failure" })),
      false,
    );
    expect(vm.state).toBe("REJECTED");
    expect(vm.reasonCode).toBe("ATM_HARDWARE_FAULT");
    expect(vm.reconciliation.dispensedAmount).toBe("0.00");
    expect(vm.reconciliation.compensatingCreditDisplay).toBe("+$200.00");
    expect(vm.reconciliation.finalCustomerImpactDisplay).toBe("$0.00");
    expect(vm.cassettes.every((c) => c.dispensedCount === 0)).toBe(true);
  });

  it("blocks automatic compensation while UNKNOWN (QUERY_DISPENSE) and handles every resolve path", () => {
    const gated = runToPause(
      baseConfig({ scenarioId: "unknown-timeout", queryResolution: "LEG_NOT_FOUND" }),
    );
    const gatedVm = buildAtmViewModel(gated, false);
    expect(gatedVm.state).toBe("UNKNOWN");
    expect(gatedVm.pendingAction).toBe("QUERY_DISPENSE");
    expect(gatedVm.canResolve).toBe(true);
    expect(gatedVm.reconciliation.compensatingCreditPosted).toBe(false);
    expect(gatedVm.reconciliation.compensatingCreditDisplay).toBe("Blocked");

    // 404 LEG_NOT_FOUND -> full compensation, REJECTED, authoritative note
    const notFoundVm = buildAtmViewModel(resolveAtmWithdrawal(gated), false);
    expect(notFoundVm.state).toBe("REJECTED");
    expect(notFoundVm.authoritativeNotFoundNote).toBe(true);
    expect(notFoundVm.reconciliation.compensatingCreditDisplay).toBe("+$200.00");

    // PARTIALLY_DISPENSED -> credit $120, COMPLETED
    const partial = runToPause(
      baseConfig({ scenarioId: "unknown-timeout", queryResolution: "PARTIALLY_DISPENSED" }),
    );
    const partialVm = buildAtmViewModel(resolveAtmWithdrawal(partial), false);
    expect(partialVm.state).toBe("COMPLETED");
    expect(partialVm.reconciliation.compensatingCreditDisplay).toBe("+$120.00");

    // DISPENSED -> no credit, COMPLETED
    const full = runToPause(
      baseConfig({ scenarioId: "unknown-timeout", queryResolution: "DISPENSED" }),
    );
    const fullVm = buildAtmViewModel(resolveAtmWithdrawal(full), false);
    expect(fullVm.state).toBe("COMPLETED");
    expect(fullVm.reconciliation.compensatingCreditPosted).toBe(false);

    // NOT_DISPENSED -> full credit, REJECTED, no 404 note
    const zero = runToPause(
      baseConfig({ scenarioId: "unknown-timeout", queryResolution: "NOT_DISPENSED" }),
    );
    const zeroVm = buildAtmViewModel(resolveAtmWithdrawal(zero), false);
    expect(zeroVm.state).toBe("REJECTED");
    expect(zeroVm.authoritativeNotFoundNote).toBe(false);

    // DIAGNOSTICS_PENDING -> stays UNKNOWN
    const stillPending = runToPause(
      baseConfig({ scenarioId: "unknown-timeout", queryResolution: "DIAGNOSTICS_PENDING" }),
    );
    const stillVm = buildAtmViewModel(resolveAtmWithdrawal(stillPending), false);
    expect(stillVm.state).toBe("UNKNOWN");
    expect(stillVm.pendingAction).toBe("QUERY_DISPENSE");
    expect(stillVm.reconciliation.compensatingCreditPosted).toBe(false);
  });

  it("ignores duplicate confirmations without double-decrementing inventory or double-crediting", () => {
    const vm = buildAtmViewModel(
      runToPause(baseConfig({ scenarioId: "duplicate-confirmation" })),
      false,
    );
    expect(vm.state).toBe("COMPLETED");
    expect(vm.ignoredDuplicateCount).toBe(1);
    expect(vm.compensationAttemptCount).toBe(1);
    expect(vm.cassettes.find((c) => c.denomination === "$20.00")?.dispensedCount).toBe(4);
    expect(vm.reconciliation.finalCustomerImpactDisplay).toBe("-$80.00");
  });

  it("flags conflicting confirmations as needsManualReview with no Resolve and no second adjustment", () => {
    const state = runToPause(baseConfig({ scenarioId: "conflicting-confirmation" }));
    const vm = buildAtmViewModel(state, false);
    expect(vm.state).toBe("UNKNOWN");
    expect(vm.needsManualReview).toBe(true);
    expect(vm.conflictingEventDetected).toBe(true);
    expect(vm.reasonCode).toBe("ATM_CONFLICTING_OUTCOME");
    expect(vm.canResolve).toBe(false);
    expect(vm.compensationAttemptCount).toBe(1);
    expect(resolveAtmWithdrawal(state)).toBe(state);
  });

  it("retries timed-out compensating credit with identical key and credits once", () => {
    const timedOut = runToPause(baseConfig({ scenarioId: "compensation-timeout" }));
    const gatedVm = buildAtmViewModel(timedOut, false);
    expect(gatedVm.state).toBe("UNKNOWN");
    expect(gatedVm.pendingAction).toBe("COMPENSATE_UNFULFILLED");
    expect(gatedVm.canResolve).toBe(true);
    expect(gatedVm.reconciliation.compensatingCreditPosted).toBe(false);

    const resolvedVm = buildAtmViewModel(resolveAtmWithdrawal(timedOut), false);
    expect(resolvedVm.state).toBe("COMPLETED");
    expect(resolvedVm.reconciliation.compensatingCreditDisplay).toBe("+$120.00");
    expect(resolvedVm.compensationAttemptCount).toBe(2);
    expect(resolvedVm.reconciliation.adjustmentTransactionId).toBe(
      gatedVm.reconciliation.adjustmentTransactionId,
    );
    expect(resolvedVm.reconciliation.adjustmentIdempotencyKey).toBe(
      gatedVm.reconciliation.adjustmentIdempotencyKey,
    );
  });

  it("halts compensating credit 422 rejection and store continuity loss as manual review", () => {
    const rej = runToPause(baseConfig({ scenarioId: "compensation-rejected" }));
    const rejVm = buildAtmViewModel(rej, false);
    expect(rejVm.state).toBe("UNKNOWN");
    expect(rejVm.needsManualReview).toBe(true);
    expect(rejVm.reasonCode).toBe("AC04");
    expect(rejVm.canResolve).toBe(false);
    expect(resolveAtmWithdrawal(rej)).toBe(rej);

    const store = runToPause(baseConfig({ scenarioId: "store-continuity-lost" }));
    const storeVm = buildAtmViewModel(store, false);
    expect(storeVm.state).toBe("UNKNOWN");
    expect(storeVm.pendingAction).toBe("QUERY_DISPENSE");
    expect(storeVm.needsManualReview).toBe(true);
    expect(storeVm.canResolve).toBe(false);
    expect(storeVm.reconciliation.compensatingCreditPosted).toBe(false);
    expect(resolveAtmWithdrawal(store)).toBe(store);
  });

  it("handles cassette depletion (ATM_CASSETTE_DEPLETED) and credits exact unfulfilled balance", () => {
    const vm = buildAtmViewModel(
      runToPause(baseConfig({ scenarioId: "cassette-depletion" })),
      false,
    );
    expect(vm.state).toBe("COMPLETED");
    expect(vm.depleted).toBe(true);
    expect(vm.reasonCode).toBe("ATM_CASSETTE_DEPLETED");
    expect(vm.reconciliation.dispensedAmount).toBe("80.00");
    expect(vm.reconciliation.unfulfilledAmount).toBe("120.00");
    expect(vm.reconciliation.compensatingCreditDisplay).toBe("+$120.00");
    expect(vm.reconciliation.finalCustomerImpactDisplay).toBe("-$80.00");
  });

  it("supports zero-decimal JPY withdrawals end-to-end", () => {
    const vm = buildAtmViewModel(
      runToPause(baseConfig({ currency: "JPY", amount: "20000", scenarioId: "mechanical-jam" })),
      false,
    );
    expect(vm.state).toBe("COMPLETED");
    expect(vm.reconciliation.requestedAmount).toBe("20000");
    expect(vm.reconciliation.dispensedAmount).toBe("8000");
    expect(vm.reconciliation.unfulfilledAmount).toBe("12000");
    expect(vm.reconciliation.finalCustomerImpactDisplay).toBe("-¥8000");
  });

  it("rejects withdrawals exceeding cassette stock or invalid monetary input", () => {
    expect(() => createInitialAtmState(baseConfig({ amount: "99999.00" }))).toThrow(
      /exceeds initial cassette inventory/,
    );
    expect(() => createInitialAtmState(baseConfig({ amount: "0.00" }))).toThrow(
      /greater than zero/,
    );
    expect(() => createInitialAtmState(baseConfig({ amount: "10.123" }))).toThrow(
      /exceeds USD precision/,
    );
  });

  it("routes USD 0.01 mechanical-jam through NOT_DISPENSED, full compensation, and REJECTED", () => {
    const finalState = runToPause(baseConfig({ amount: "0.01", scenarioId: "mechanical-jam" }));
    const vm = buildAtmViewModel(finalState, false);

    expect(vm.state).toBe("REJECTED");
    expect(vm.hardwareState).toBe("NOT_DISPENSED");
    expect(vm.reasonCode).toBe("ATM_HARDWARE_FAULT");
    expect(vm.reconciliation.requestedAmount).toBe("0.01");
    expect(vm.reconciliation.dispensedAmount).toBe("0.00");
    expect(vm.reconciliation.unfulfilledAmount).toBe("0.01");
    expect(vm.reconciliation.compensatingCreditDisplay).toBe("+$0.01");
    expect(vm.reconciliation.finalCustomerImpactDisplay).toBe("$0.00");
    expect(vm.cassettes.every((c) => c.dispensedCount === 0)).toBe(true);
    expect(vm.compensationAttemptCount).toBe(1);
  });

  it("queries issuing-bank adjustment leg and verifies store continuity before compensating from UNKNOWN (ADR 0002 §7)", () => {
    // 1. LEG_NOT_FOUND -> queries {txId}-adj?leg=CREDIT before posting compensation once
    const gated = runToPause(
      baseConfig({ scenarioId: "unknown-timeout", queryResolution: "LEG_NOT_FOUND" }),
    );
    const settled = resolveAtmWithdrawal(gated, {
      adjustmentQueryOutcome: "NOT_FOUND_SAME_STORE",
    });
    const bankQueryIdx = settled.traceEvents.findIndex(
      (e) =>
        e.stage === "COMPENSATE_UNFULFILLED" &&
        e.target === "bank-a" &&
        (e.request as { query?: string } | undefined)?.query ===
          `${gated.transactionId}-adj?leg=CREDIT`,
    );
    const compPostIdx = settled.traceEvents.findIndex(
      (e) => e.stage === "COMPENSATING_CREDIT_POSTED",
    );
    expect(bankQueryIdx).toBeGreaterThan(-1);
    expect(compPostIdx).toBeGreaterThan(bankQueryIdx);
    expect(settled.compensationAttemptCount).toBe(1);
    expect(resolveAtmWithdrawal(settled)).toBe(settled);

    // 2. Bank already COMPLETED adjustment -> settles without sending a second credit
    const partialGated = runToPause(
      baseConfig({ scenarioId: "unknown-timeout", queryResolution: "PARTIALLY_DISPENSED" }),
    );
    const alreadyPaid = resolveAtmWithdrawal(partialGated, { adjustmentQueryOutcome: "COMPLETED" });
    expect(alreadyPaid.state).toBe("COMPLETED");
    expect(alreadyPaid.compensatingCreditPosted).toBe(true);
    expect(alreadyPaid.compensationAttemptCount).toBe(0);

    // 3. Bank store ID changed -> UNKNOWN, needsManualReview, NO credit sent
    const changedStore = resolveAtmWithdrawal(gated, {
      adjustmentQueryOutcome: "STORE_ID_CHANGED",
    });
    expect(changedStore.state).toBe("UNKNOWN");
    expect(changedStore.pendingAction).toBe("COMPENSATE_UNFULFILLED");
    expect(changedStore.needsManualReview).toBe(true);
    expect(changedStore.compensatingCreditPosted).toBe(false);
    expect(changedStore.compensationAttemptCount).toBe(0);
    expect(changedStore.cassettes.every((c) => c.dispensedCount === 0)).toBe(true);

    // 4. Bank query INCONCLUSIVE -> UNKNOWN / COMPENSATE_UNFULFILLED, retryable, NO credit sent
    const inconclusive = resolveAtmWithdrawal(gated, { adjustmentQueryOutcome: "INCONCLUSIVE" });
    expect(inconclusive.state).toBe("UNKNOWN");
    expect(inconclusive.pendingAction).toBe("COMPENSATE_UNFULFILLED");
    expect(inconclusive.needsManualReview).toBe(false);
    expect(inconclusive.compensatingCreditPosted).toBe(false);
    expect(inconclusive.compensationAttemptCount).toBe(0);

    // 5. Bank recorded REJECTED (AC04) -> UNKNOWN, needsManualReview, NO credit sent
    const rejected = resolveAtmWithdrawal(gated, { adjustmentQueryOutcome: "REJECTED" });
    expect(rejected.state).toBe("UNKNOWN");
    expect(rejected.pendingAction).toBe("COMPENSATE_UNFULFILLED");
    expect(rejected.needsManualReview).toBe(true);
    expect(rejected.reasonCode).toBe("AC04");
    expect(rejected.compensatingCreditPosted).toBe(false);
    expect(rejected.compensationAttemptCount).toBe(0);
  });
});
