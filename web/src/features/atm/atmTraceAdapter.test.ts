import { describe, expect, it } from "vitest";
import {
  toAtmTopologyFaults,
  toAtmTopologyParticipants,
  toAtmTraceResponse,
  toAtmTransferResponse,
} from "./atmTraceAdapter";
import {
  buildAtmViewModel,
  createInitialAtmState,
  stepAtmSimulation,
} from "./engine/atmEngine";

function runMechanicalJamVm() {
  let state = createInitialAtmState({
    sourceInstitution: "bank-a",
    sourceAccount: "ACC-1",
    terminalId: "atm-01",
    amount: "200.00",
    currency: "USD",
    scenarioId: "mechanical-jam",
    queryResolution: "LEG_NOT_FOUND",
    seed: "phase2-trace-test",
    speed: "normal",
  });
  for (let i = 0; i < 8; i++) {
    const next = stepAtmSimulation(state);
    if (next === state) break;
    state = next;
  }
  return buildAtmViewModel(state, false);
}

describe("atmTraceAdapter (Phase 2)", () => {
  it("projects ATM participants with CASH_DISPENSE and STATUS_QUERY capabilities", () => {
    const vm = runMechanicalJamVm();
    const participants = toAtmTopologyParticipants(vm);
    expect(participants).toHaveLength(2);
    expect(participants[0]).toMatchObject({ id: "bank-a", type: "BANK" });
    expect(participants[1]).toMatchObject({
      id: "atm-01",
      type: "ATM",
      capabilities: ["CASH_DISPENSE", "STATUS_QUERY"],
      provenance: "SYNTHETIC",
    });
  });

  it("emits canonical TransferResponse and TraceResponse stages for TraceWaterfall", () => {
    const vm = runMechanicalJamVm();
    const transfer = toAtmTransferResponse(vm, "sandbox");
    const trace = toAtmTraceResponse(vm);

    expect(transfer.transactionId).toBe(vm.transactionId);
    expect(transfer.to).toEqual({ institutionId: "atm-01", accountReference: "TERMINAL" });
    expect(transfer.state).toBe("COMPLETED");
    expect(trace.transactionId).toBe(vm.transactionId);

    const stages = trace.events.map((e) => e.stage);
    expect(stages).toEqual([
      "WITHDRAWAL_REQUESTED",
      "DEBIT_COMMITTED",
      "DISPENSE_STATUS_CONFIRMED",
      "COMPENSATING_CREDIT_POSTED",
    ]);

    const compEvent = trace.events[3];
    expect(compEvent.kind).toBe("OUTBOUND_CALL");
    expect(compEvent.request).toMatchObject({
      direction: "CREDIT",
      reversalOf: null,
      amount: "120.00",
      provenance: "SYNTHETIC",
    });
  });

  it("maps fault pills accurately without labeling conflicting outcomes as TIMEOUT", () => {
    const jamVm = runMechanicalJamVm();
    expect(toAtmTopologyFaults(jamVm)).toEqual([]);
    expect(toAtmTopologyFaults({ ...jamVm, scenarioId: "unknown-timeout" })).toEqual([
      { faultId: "atm-unknown-timeout", target: "atm-01", type: "TIMEOUT" },
    ]);
    expect(toAtmTopologyFaults({ ...jamVm, scenarioId: "conflicting-confirmation" })).toEqual([]);
    expect(toAtmTopologyFaults({ ...jamVm, scenarioId: "duplicate-confirmation" })).toEqual([
      { faultId: "atm-duplicate-confirmation", target: "atm-01", type: "DUPLICATE_DELIVERY" },
    ]);
  });
});
