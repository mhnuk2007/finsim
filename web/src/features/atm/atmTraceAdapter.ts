import type {
  FaultRuleDto,
  Institution,
  TraceEventDto,
  TraceResponse,
  TransferResponse,
} from "@/api/types";
import type { TraceQuery } from "@/features/traces/useTransferTrace";
import type { AtmViewModel } from "./types";

/**
 * Projects the shared `AtmViewModel` into FinSim's canonical `Institution`, `TransferResponse`,
 * `TraceResponse`, and `TraceQuery` shapes so `TopologyCanvas` and `TraceWaterfall` render ATM
 * withdrawals with zero duplicated tracing or graph infrastructure.
 */

export function toAtmTopologyParticipants(vm: AtmViewModel): Institution[] {
  return [
    {
      id: vm.sourceInstitution,
      name: `Issuing Bank (${vm.sourceInstitution})`,
      type: "BANK",
      baseUrl: `http://${vm.sourceInstitution}:9001`,
      capabilities: ["ACCOUNT_DEBIT", "ACCOUNT_CREDIT", "STATUS_QUERY"],
      status: "ACTIVE",
      provenance: "SYNTHETIC",
    },
    {
      id: vm.terminalId,
      name: `ATM Terminal (${vm.terminalId})`,
      type: "ATM",
      baseUrl: `http://${vm.terminalId}:9005`,
      capabilities: ["CASH_DISPENSE", "STATUS_QUERY"],
      status: "ACTIVE",
      provenance: "SYNTHETIC",
    },
  ];
}

export function toAtmTopologyFaults(vm: AtmViewModel): FaultRuleDto[] {
  if (vm.scenarioId === "unknown-timeout") {
    return [{ faultId: `atm-${vm.scenarioId}`, target: vm.terminalId, type: "TIMEOUT" }];
  }
  if (vm.scenarioId === "duplicate-confirmation") {
    return [
      {
        faultId: "atm-duplicate-confirmation",
        target: vm.terminalId,
        type: "DUPLICATE_DELIVERY",
      },
    ];
  }
  if (vm.scenarioId === "compensation-timeout") {
    return [{ faultId: "comp-credit-timeout", target: vm.sourceInstitution, type: "TIMEOUT" }];
  }
  return [];
}

/**
 * Derives semantic `stageHistory` outcome directly from recorded stage/event semantics —
 * never from presentation severity (`success`/`warning`/`failure`).
 */
function stageOutcomeForEvent(stage: string, label: string): string {
  switch (stage) {
    case "DEBIT_COMMITTED":
    case "DISPENSE_STATUS_CONFIRMED":
      return "COMPLETED";
    case "COMPENSATING_CREDIT_POSTED":
      return label.startsWith("STATUS_QUERY") && label.includes("404") ? "INFO" : "COMPLETED";
    case "COMPENSATING_CREDIT_REJECTED":
      return "REJECTED";
    case "DIAGNOSTICS_PENDING":
    case "STORE_CONTINUITY_LOST":
    case "COMPENSATING_CREDIT_UNKNOWN":
    case "CONFLICTING_OUTCOME":
      return "UNKNOWN";
    case "WITHDRAWAL_REQUESTED":
    case "DUPLICATE_IGNORED":
    default:
      return "INFO";
  }
}

export function toAtmTransferResponse(vm: AtmViewModel, networkId: string): TransferResponse {
  const persisted = vm.timeline.filter((e) => !e.localOnly);
  const createdAt = persisted[0]?.timestamp ?? "2027-01-01T00:00:00.000Z";
  const updatedAt = persisted[persisted.length - 1]?.timestamp ?? createdAt;
  return {
    networkId,
    createdAt,
    updatedAt,
    transactionId: vm.transactionId,
    state: vm.state,
    currentStage: vm.currentStage,
    reasonCode: vm.reasonCode,
    emittedBy:
      vm.state === "REJECTED"
        ? "DESTINATION"
        : vm.reasonCode === "AC04"
          ? "SOURCE"
          : vm.reasonCode === "ATM_CONFLICTING_OUTCOME"
            ? "DESTINATION"
            : null,
    pendingAction: vm.pendingAction,
    needsManualReview: vm.needsManualReview,
    from: { institutionId: vm.sourceInstitution, accountReference: vm.sourceAccount },
    to: { institutionId: vm.terminalId, accountReference: "TERMINAL" },
    money: { amount: vm.reconciliation.requestedAmount, currency: vm.currency },
    reference: `ATM-${vm.scenarioId}`,
    stageHistory: persisted.map((e) => ({
      stage: e.stage,
      outcome: stageOutcomeForEvent(e.stage, e.label),
      at: e.timestamp ?? createdAt,
      details: e.detail,
    })),
    provenance: "SYNTHETIC",
  };
}

export function toAtmTraceResponse(vm: AtmViewModel): TraceResponse {
  const events: TraceEventDto[] = vm.traceEvents.map((e) => ({
    at: e.at,
    virtualAt: e.virtualAt,
    kind: e.kind,
    stage: e.stage,
    ...(e.target ? { target: e.target } : {}),
    ...(e.request !== undefined ? { request: e.request } : {}),
    ...(e.response !== undefined ? { response: e.response } : {}),
    ...(e.faultId ? { faultId: e.faultId } : {}),
    ...(e.fromState ? { fromState: e.fromState } : {}),
    ...(e.toState ? { toState: e.toState } : {}),
  }));
  return {
    transactionId: vm.transactionId,
    events,
  };
}

export function toAtmTraceQuery(vm: AtmViewModel): TraceQuery {
  return {
    data: toAtmTraceResponse(vm),
    isPending: false,
    isFetching: false,
    error: null,
    failureCount: 0,
    errorUpdateCount: 0,
    refetch: () => Promise.resolve(),
  } as unknown as TraceQuery;
}
