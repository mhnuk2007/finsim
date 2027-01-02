import type { ConnectionMode, PendingAction, TransferState } from "@/api/types";
import type {
  AtmAdjustmentQueryOutcome,
  AtmCassetteRow,
  AtmCassetteSpec,
  AtmConfig,
  AtmDispensedNote,
  AtmDispenseResult,
  AtmReasonCode,
  AtmStageId,
  AtmSyntheticTraceEvent,
  AtmTimelineEvent,
  AtmViewModel,
} from "../types";

export interface AtmResolveOptions {
  /** Overrides the issuing-bank `{txId}-adj?leg=CREDIT` inquiry outcome per ADR 0002 §7. */
  adjustmentQueryOutcome?: AtmAdjustmentQueryOutcome;
}
import {
  allocateNotes,
  createDefaultCassettes,
  formatCurrencyAmount,
  formatMinorUnits,
  parseMinorUnits,
  totalCassetteRemainingMinor,
  validateConservation,
} from "./money";
import {
  computePartialDispenseMinor,
  deriveAdjustmentId,
  deriveAdjustmentIdempotencyKey,
  deriveAtmTransactionId,
  getAtmScenario,
} from "./scenarios";

export interface AtmEngineState {
  mode: ConnectionMode;
  config: AtmConfig;
  transactionId: string;
  adjustmentTransactionId: string;
  adjustmentIdempotencyKey: string;
  requestedMinor: bigint;
  dispensedMinor: bigint | null;
  unfulfilledMinor: bigint | null;
  debitCommitted: boolean;
  compensatingCreditPosted: boolean;
  compensatingCreditMinor: bigint | null;
  compensationAttemptCount: number;
  state: TransferState;
  pendingAction: PendingAction;
  needsManualReview: boolean;
  manualReviewReason: string | null;
  hardwareState: string;
  reasonCode: AtmReasonCode | null;
  currentStage: AtmStageId;
  isComplete: boolean;
  authoritativeNotFoundNote: boolean;
  jammed: boolean;
  depleted: boolean;
  dispenseRecorded: boolean;
  ignoredDuplicateCount: number;
  conflictingEventDetected: boolean;
  cassettes: AtmCassetteSpec[];
  dispensedNotes: AtmDispensedNote[];
  conservationValid: boolean | null;
  conservationDetail: string;
  timeline: AtmTimelineEvent[];
  traceEvents: AtmSyntheticTraceEvent[];
  statusAnnouncement: string;
  errorMessage: string | null;
  stepCursor: number;
  virtualClockSeconds: number;
}

function nextVirtualIso(seconds: number): string {
  return new Date(Date.UTC(2027, 0, 1, 0, 0, seconds)).toISOString();
}

function appendEvent(
  state: AtmEngineState,
  timelineItem: Omit<AtmTimelineEvent, "id" | "timestamp">,
  traceItem?: Omit<AtmSyntheticTraceEvent, "at" | "virtualAt">,
): {
  timeline: AtmTimelineEvent[];
  traceEvents: AtmSyntheticTraceEvent[];
  virtualClockSeconds: number;
} {
  const nextSec = state.virtualClockSeconds + (timelineItem.localOnly ? 0 : 1);
  const ts = nextVirtualIso(nextSec);
  const nextTimeline: AtmTimelineEvent[] = [
    ...state.timeline,
    {
      ...timelineItem,
      id: `${state.transactionId}-ev-${state.timeline.length + 1}`,
      timestamp: timelineItem.localOnly ? null : ts,
    },
  ];
  const nextTrace = traceItem
    ? [...state.traceEvents, { ...traceItem, at: ts, virtualAt: ts }]
    : state.traceEvents;
  return { timeline: nextTimeline, traceEvents: nextTrace, virtualClockSeconds: nextSec };
}

function applyDispenseOutcomeToCassettes(
  cassettes: readonly AtmCassetteSpec[],
  amountMinor: bigint,
  currency: AtmConfig["currency"],
  preferredDenomMinor?: bigint,
): {
  ok: true;
  cassettes: AtmCassetteSpec[];
  notes: AtmDispensedNote[];
  depleted: boolean;
} | { ok: false; error: string } {
  const totalAvailable = totalCassetteRemainingMinor(cassettes);
  if (amountMinor > totalAvailable) {
    return {
      ok: false,
      error: `Impossible dispense rejected: requested physical dispense ${formatCurrencyAmount(amountMinor, currency)} exceeds available cassette stock ${formatCurrencyAmount(totalAvailable, currency)}.`,
    };
  }
  const allocation = allocateNotes(amountMinor, cassettes, preferredDenomMinor);
  if (!allocation) {
    return {
      ok: false,
      error: `Cannot dispense ${formatCurrencyAmount(amountMinor, currency)} using available cassette denominations.`,
    };
  }
  const nextCassettes = cassettes.map((slot) => {
    const alloc = allocation.find((a) => a.denominationMinor === slot.denominationMinor);
    return alloc
      ? { ...slot, dispensedCount: slot.dispensedCount + alloc.count }
      : { ...slot };
  });
  const notes: AtmDispensedNote[] = [];
  let noteIdx = 1;
  for (const alloc of allocation) {
    for (let i = 0; i < alloc.count; i++) {
      notes.push({
        id: `note-${noteIdx++}-${alloc.denominationMinor.toString()}`,
        denomination: formatCurrencyAmount(alloc.denominationMinor, currency),
        denominationMinor: alloc.denominationMinor,
      });
    }
  }
  const depleted = totalCassetteRemainingMinor(nextCassettes) === 0n;
  return { ok: true, cassettes: nextCassettes, notes, depleted };
}

/**
 * Validates and initializes a fresh deterministic ATM simulation state.
 * Throws a descriptive error for invalid monetary inputs (negative, scale overflow, or zero).
 */
export function createInitialAtmState(
  config: AtmConfig,
  mode: ConnectionMode = "demo",
): AtmEngineState {
  const requestedMinor = parseMinorUnits(config.amount, config.currency);
  if (requestedMinor <= 0n) {
    throw new Error("Withdrawal amount must be greater than zero.");
  }
  const transactionId = deriveAtmTransactionId(config.seed);
  const cassettes: AtmCassetteSpec[] =
    config.scenarioId === "cassette-depletion"
      ? [
          {
            denominationMinor: config.currency === "JPY" ? 1000n : config.currency === "GBP" ? 2000n : 2000n,
            initialCount: config.currency === "JPY" ? 8 : 4,
            dispensedCount: 0,
          },
        ]
      : createDefaultCassettes(config.currency);
  const available = totalCassetteRemainingMinor(cassettes);
  if (config.scenarioId !== "cassette-depletion" && requestedMinor > available) {
    throw new Error(
      `Withdrawal ${formatCurrencyAmount(requestedMinor, config.currency)} exceeds initial cassette inventory ${formatCurrencyAmount(available, config.currency)}.`,
    );
  }
  const scenario = getAtmScenario(config.scenarioId);
  return {
    mode,
    config,
    transactionId,
    adjustmentTransactionId: deriveAdjustmentId(transactionId),
    adjustmentIdempotencyKey: deriveAdjustmentIdempotencyKey(transactionId),
    requestedMinor,
    dispensedMinor: null,
    unfulfilledMinor: null,
    debitCommitted: false,
    compensatingCreditPosted: false,
    compensatingCreditMinor: null,
    compensationAttemptCount: 0,
    state: "CREATED",
    pendingAction: "NONE",
    needsManualReview: false,
    manualReviewReason: null,
    hardwareState: "IDLE",
    reasonCode: null,
    currentStage: "IDLE",
    isComplete: false,
    authoritativeNotFoundNote: false,
    jammed: false,
    depleted: false,
    dispenseRecorded: false,
    ignoredDuplicateCount: 0,
    conflictingEventDetected: false,
    cassettes,
    dispensedNotes: [],
    conservationValid: null,
    conservationDetail: "Awaiting verified physical dispense outcome.",
    timeline: [],
    traceEvents: [],
    statusAnnouncement: `Ready to simulate ${scenario.label} for ${formatCurrencyAmount(requestedMinor, config.currency)} (seed ${config.seed || "default"}).`,
    errorMessage: null,
    stepCursor: 0,
    virtualClockSeconds: 0,
  };
}

function buildDispensePayload(
  state: AtmEngineState,
  dispensedMinor: bigint,
  status: AtmDispenseResult["status"],
  reasonCode?: AtmReasonCode,
): AtmDispenseResult {
  const unfulfilledMinor = state.requestedMinor - dispensedMinor;
  return {
    eventType:
      status === "DIAGNOSTICS_PENDING" ? "DISPENSE_DIAGNOSTICS_PENDING" : "DISPENSE_STATUS_CONFIRMED",
    terminalId: state.config.terminalId,
    transactionId: state.transactionId,
    currency: state.config.currency,
    requestedAmount: formatMinorUnits(state.requestedMinor, state.config.currency),
    dispensedAmount: formatMinorUnits(dispensedMinor, state.config.currency),
    unfulfilledAmount: formatMinorUnits(unfulfilledMinor, state.config.currency),
    status,
    ...(reasonCode ? { reasonCode } : {}),
    provenance: "SYNTHETIC",
  };
}

function postCompensatingCredit(
  state: AtmEngineState,
  unfulfilledMinor: bigint,
  finalState: "COMPLETED" | "REJECTED",
  reasonCode: AtmReasonCode | null,
): AtmEngineState {
  const reqStr = formatCurrencyAmount(state.requestedMinor, state.config.currency);
  const compStr = formatCurrencyAmount(unfulfilledMinor, state.config.currency);
  const events = appendEvent(
    state,
    {
      stage: "COMPENSATING_CREDIT_POSTED",
      label: "COMPENSATING_CREDIT_POSTED",
      participant: state.config.sourceInstitution,
      status: "success",
      amount: `+${compStr}`,
      localOnly: false,
      detail: `Idempotent CREDIT (${state.adjustmentTransactionId}, reversalOf: null, key: ${state.adjustmentIdempotencyKey}) posted for unfulfilled amount.`,
    },
    {
      kind: "OUTBOUND_CALL",
      stage: "COMPENSATING_CREDIT_POSTED",
      target: state.config.sourceInstitution,
      request: {
        transactionId: state.adjustmentTransactionId,
        idempotencyKey: state.adjustmentIdempotencyKey,
        direction: "CREDIT",
        reversalOf: null,
        amount: formatMinorUnits(unfulfilledMinor, state.config.currency),
        currency: state.config.currency,
        provenance: "SYNTHETIC",
      },
      response: {
        status: "COMPLETED",
        provenance: "SYNTHETIC",
      },
      fromState: state.state,
      toState: finalState,
    },
  );
  return {
    ...state,
    ...events,
    compensatingCreditPosted: true,
    compensatingCreditMinor: unfulfilledMinor,
    compensationAttemptCount: state.compensationAttemptCount + 1,
    state: finalState,
    pendingAction: "NONE",
    reasonCode: finalState === "REJECTED" ? (reasonCode ?? "ATM_HARDWARE_FAULT") : reasonCode,
    currentStage: "FINALIZED",
    isComplete: true,
    statusAnnouncement:
      finalState === "COMPLETED"
        ? `Compensating credit of ${compStr} posted. Withdrawal COMPLETED with net customer impact -${formatCurrencyAmount(state.requestedMinor - unfulfilledMinor, state.config.currency)}.`
        : `Full compensating credit of ${compStr} posted for ${reqStr} withdrawal. Final state REJECTED.`,
  };
}

/**
 * Advances the deterministic ATM withdrawal simulation by exactly one stage.
 * Animation timers call this without altering financial rules; stepping manually uses the exact
 * same transition function.
 */
export function stepAtmSimulation(current: AtmEngineState): AtmEngineState {
  if (current.isComplete || (current.state === "UNKNOWN" && current.pendingAction !== "NONE")) {
    return current;
  }

  const { currency, scenarioId, sourceInstitution, sourceAccount, terminalId } = current.config;
  const reqDisplay = formatCurrencyAmount(current.requestedMinor, currency);

  // Step 0 -> 1: WITHDRAWAL_REQUESTED
  if (current.stepCursor === 0) {
    const events = appendEvent(
      current,
      {
        stage: "WITHDRAWAL_REQUESTED",
        label: "WITHDRAWAL_REQUESTED",
        participant: "FinSim Orchestrator",
        status: "info",
        amount: reqDisplay,
        localOnly: false,
        detail: `Initiated withdrawal ${current.transactionId} from ${sourceInstitution}:${sourceAccount} at ${terminalId}.`,
      },
      {
        kind: "STAGE",
        stage: "WITHDRAWAL_REQUESTED",
        target: null,
        request: {
          transactionId: current.transactionId,
          from: { institutionId: sourceInstitution, accountReference: sourceAccount },
          terminalId,
          amount: formatMinorUnits(current.requestedMinor, currency),
          currency,
        },
        fromState: "CREATED",
        toState: "ACCEPTED",
      },
    );
    return {
      ...current,
      ...events,
      state: "ACCEPTED",
      currentStage: "WITHDRAWAL_REQUESTED",
      stepCursor: 1,
      statusAnnouncement: `Withdrawal ${current.transactionId} requested for ${reqDisplay}.`,
    };
  }

  // Step 1 -> 2: DEBIT_COMMITTED
  if (current.stepCursor === 1) {
    const events = appendEvent(
      current,
      {
        stage: "DEBIT_COMMITTED",
        label: "DEBIT_COMMITTED",
        participant: sourceInstitution,
        status: "success",
        amount: `-${reqDisplay}`,
        localOnly: false,
        detail: `Issuing bank committed customer DEBIT on ${sourceAccount}.`,
      },
      {
        kind: "OUTBOUND_CALL",
        stage: "DEBIT_COMMITTED",
        target: sourceInstitution,
        request: {
          transactionId: current.transactionId,
          direction: "DEBIT",
          amount: formatMinorUnits(current.requestedMinor, currency),
          currency,
          provenance: "SYNTHETIC",
        },
        response: { status: "COMPLETED", provenance: "SYNTHETIC" },
        fromState: "ACCEPTED",
        toState: "IN_PROGRESS",
      },
    );
    return {
      ...current,
      ...events,
      debitCommitted: true,
      state: "IN_PROGRESS",
      currentStage: "DEBIT_COMMITTED",
      stepCursor: 2,
      statusAnnouncement: `Issuing bank committed debit of ${reqDisplay}. Preparing ATM dispense command.`,
    };
  }

  // Step 2 -> 3: DISPENSING (local UI animation stage, never persisted as backend truth)
  if (current.stepCursor === 2) {
    const events = appendEvent(current, {
      stage: "DISPENSING",
      label: "DISPENSING (local animation)",
      participant: terminalId,
      status: "info",
      amount: null,
      localOnly: true,
      detail:
        "Local UI preview stage visualizing banknote ejection. Animations never determine financial outcomes.",
    });
    return {
      ...current,
      ...events,
      hardwareState: "DISPENSING",
      currentStage: "DISPENSING",
      stepCursor: 3,
      statusAnnouncement: `ATM ${terminalId} is attempting to dispense ${reqDisplay}.`,
    };
  }

  // Step 3 -> 4: Physical dispense outcome (or timeout / store loss)
  if (current.stepCursor === 3) {
    if (scenarioId === "unknown-timeout") {
      const payload = buildDispensePayload(current, 0n, "DIAGNOSTICS_PENDING");
      const events = appendEvent(
        current,
        {
          stage: "DIAGNOSTICS_PENDING",
          label: "DIAGNOSTICS_PENDING → UNKNOWN",
          participant: terminalId,
          status: "warning",
          amount: null,
          localOnly: false,
          detail:
            "Transport timeout / non-terminal DIAGNOSTICS_PENDING. FinSim enters UNKNOWN (QUERY_DISPENSE) and blocks automatic compensation.",
        },
        {
          kind: "FAULT_INJECTED",
          stage: "ATM_DISPENSE",
          target: terminalId,
          faultId: "atm-timeout-diagnostics",
          response: payload,
          fromState: "IN_PROGRESS",
          toState: "UNKNOWN",
        },
      );
      return {
        ...current,
        ...events,
        state: "UNKNOWN",
        pendingAction: "QUERY_DISPENSE",
        hardwareState: "DIAGNOSTICS_PENDING",
        currentStage: "DIAGNOSTICS_PENDING",
        conservationValid: null,
        conservationDetail: "Blocked: physical outcome unverified. Resolve to query ATM status.",
        stepCursor: 4,
        statusAnnouncement:
          "Physical outcome unverified. Withdrawal entered UNKNOWN state with pendingAction QUERY_DISPENSE. Automatic compensation is blocked.",
      };
    }

    if (scenarioId === "store-continuity-lost") {
      const events = appendEvent(
        current,
        {
          stage: "STORE_CONTINUITY_LOST",
          label: "ATM 404 WITH CHANGED STORE ID",
          participant: terminalId,
          status: "failure",
          amount: null,
          localOnly: false,
          detail:
            "ATM returned 404, but its store ID changed after restart (ADR 0002 §7). A 404 does not prove $0 was dispensed, so compensation is blocked pending manual review.",
        },
        {
          kind: "STATE_CHANGE",
          stage: "STORE_CONTINUITY_LOST",
          target: terminalId,
          response: { error: "STORE_ID_CHANGED", status: 404 },
          fromState: "IN_PROGRESS",
          toState: "UNKNOWN",
        },
      );
      return {
        ...current,
        ...events,
        state: "UNKNOWN",
        pendingAction: "QUERY_DISPENSE",
        needsManualReview: true,
        manualReviewReason:
          "ATM store continuity could not be established (store ID changed). Automatic compensation and Resolve are blocked because cash may already have been dispensed.",
        hardwareState: "UNKNOWN_STORE",
        currentStage: "STORE_CONTINUITY_LOST",
        conservationValid: null,
        conservationDetail: "Physical store replaced: cannot prove dispensed amount from 404.",
        stepCursor: 4,
        statusAnnouncement:
          "Manual review required: ATM store continuity lost. Compensation is blocked and Resolve is unavailable.",
      };
    }

    if (scenarioId === "clean-dispense") {
      const applied = applyDispenseOutcomeToCassettes(
        current.cassettes,
        current.requestedMinor,
        currency,
      );
      if (!applied.ok) {
        return {
          ...current,
          errorMessage: applied.error,
          statusAnnouncement: applied.error,
          needsManualReview: true,
          manualReviewReason: applied.error,
          state: "UNKNOWN",
        };
      }
      const conservation = validateConservation(current.requestedMinor, current.requestedMinor, 0n);
      const payload = buildDispensePayload(current, current.requestedMinor, "DISPENSED");
      const events = appendEvent(
        current,
        {
          stage: "DISPENSE_STATUS_CONFIRMED",
          label: "DISPENSE_STATUS_CONFIRMED",
          participant: terminalId,
          status: "success",
          amount: reqDisplay,
          localOnly: false,
          detail: "Full cash delivery confirmed. No compensating credit required.",
        },
        {
          kind: "STATE_CHANGE",
          stage: "DISPENSE_STATUS_CONFIRMED",
          target: terminalId,
          response: payload,
          fromState: "IN_PROGRESS",
          toState: "COMPLETED",
        },
      );
      return {
        ...current,
        ...events,
        dispensedMinor: current.requestedMinor,
        unfulfilledMinor: 0n,
        cassettes: applied.cassettes,
        dispensedNotes: applied.notes,
        depleted: applied.depleted,
        dispenseRecorded: true,
        hardwareState: "DISPENSED",
        conservationValid: conservation.valid,
        conservationDetail: `${formatMinorUnits(current.requestedMinor, currency)} = ${formatMinorUnits(current.requestedMinor, currency)} + ${formatMinorUnits(0n, currency)}`,
        state: "COMPLETED",
        pendingAction: "NONE",
        currentStage: "FINALIZED",
        isComplete: true,
        stepCursor: 4,
        statusAnnouncement: `Clean dispense confirmed for ${reqDisplay}. Withdrawal COMPLETED with no compensation needed.`,
      };
    }

    if (scenarioId === "pre-dispense-failure") {
      const conservation = validateConservation(current.requestedMinor, 0n, current.requestedMinor);
      const payload = buildDispensePayload(current, 0n, "NOT_DISPENSED", "ATM_HARDWARE_FAULT");
      const events = appendEvent(
        current,
        {
          stage: "DISPENSE_STATUS_CONFIRMED",
          label: "DISPENSE_STATUS_CONFIRMED (NOT_DISPENSED)",
          participant: terminalId,
          status: "failure",
          amount: formatCurrencyAmount(0n, currency),
          localOnly: false,
          detail:
            "ATM confirmed zero banknotes left the dispenser (ATM_HARDWARE_FAULT). Full compensating credit required.",
        },
        {
          kind: "OUTBOUND_CALL",
          stage: "DISPENSE_STATUS_CONFIRMED",
          target: terminalId,
          response: payload,
          fromState: "IN_PROGRESS",
          toState: "IN_PROGRESS",
        },
      );
      return {
        ...current,
        ...events,
        dispensedMinor: 0n,
        unfulfilledMinor: current.requestedMinor,
        dispenseRecorded: true,
        jammed: true,
        hardwareState: "NOT_DISPENSED",
        reasonCode: "ATM_HARDWARE_FAULT",
        conservationValid: conservation.valid,
        conservationDetail: `${formatMinorUnits(current.requestedMinor, currency)} = ${formatMinorUnits(0n, currency)} + ${formatMinorUnits(current.requestedMinor, currency)}`,
        currentStage: "DISPENSE_STATUS_CONFIRMED",
        stepCursor: 4,
        statusAnnouncement: `ATM confirmed zero cash dispensed (ATM_HARDWARE_FAULT). Ready to credit full ${reqDisplay}.`,
      };
    }

    // Partial jam / cassette depletion scenarios
    const isDepletion = scenarioId === "cassette-depletion";
    const totalAvailable = totalCassetteRemainingMinor(current.cassettes);
    const partialPlan = isDepletion
      ? {
          dispensedMinor: totalAvailable < current.requestedMinor ? totalAvailable : current.requestedMinor,
          preferredDenomMinor: current.cassettes[0]?.denominationMinor,
        }
      : computePartialDispenseMinor(current.requestedMinor, currency);
    const { dispensedMinor, preferredDenomMinor } = partialPlan;
    const unfulfilledMinor = current.requestedMinor - dispensedMinor;
    const reasonCode: AtmReasonCode = isDepletion ? "ATM_CASSETTE_DEPLETED" : "ATM_HARDWARE_FAULT";
    const conservation = validateConservation(
      current.requestedMinor,
      dispensedMinor,
      unfulfilledMinor,
    );
    if (!conservation.valid) {
      return {
        ...current,
        conservationValid: false,
        conservationDetail: conservation.reason ?? "Invalid conservation check.",
        errorMessage: conservation.reason,
        needsManualReview: true,
        manualReviewReason: conservation.reason,
        state: "UNKNOWN",
      };
    }

    // A partial dispense requires a positive dispensed amount. When the computed physical
    // amount rounds to zero (e.g. USD 0.01 under mechanical-jam), route strictly through
    // NOT_DISPENSED -> full compensation -> REJECTED without touching cassette inventory.
    if (dispensedMinor === 0n) {
      const zeroPayload = buildDispensePayload(current, 0n, "NOT_DISPENSED", "ATM_HARDWARE_FAULT");
      const zeroEvents = appendEvent(
        current,
        {
          stage: "DISPENSE_STATUS_CONFIRMED",
          label: "DISPENSE_STATUS_CONFIRMED (NOT_DISPENSED)",
          participant: terminalId,
          status: "failure",
          amount: formatCurrencyAmount(0n, currency),
          localOnly: false,
          detail:
            "Mechanical jam before any banknote could be dispensed (ATM_HARDWARE_FAULT). Routed as NOT_DISPENSED — full compensating credit required.",
        },
        {
          kind: "OUTBOUND_CALL",
          stage: "DISPENSE_STATUS_CONFIRMED",
          target: terminalId,
          response: zeroPayload,
          fromState: "IN_PROGRESS",
          toState: "IN_PROGRESS",
        },
      );
      return {
        ...current,
        ...zeroEvents,
        dispensedMinor: 0n,
        unfulfilledMinor: current.requestedMinor,
        dispenseRecorded: true,
        jammed: true,
        hardwareState: "NOT_DISPENSED",
        reasonCode: "ATM_HARDWARE_FAULT",
        conservationValid: true,
        conservationDetail: `${formatMinorUnits(current.requestedMinor, currency)} = ${formatMinorUnits(0n, currency)} + ${formatMinorUnits(current.requestedMinor, currency)}`,
        currentStage: "DISPENSE_STATUS_CONFIRMED",
        stepCursor: 4,
        statusAnnouncement: `Zero cash dispensed before jam (NOT_DISPENSED, ATM_HARDWARE_FAULT). Ready to credit full ${reqDisplay}.`,
      };
    }

    const applied = applyDispenseOutcomeToCassettes(
      current.cassettes,
      dispensedMinor,
      currency,
      preferredDenomMinor,
    );
    if (!applied.ok) {
      return {
        ...current,
        errorMessage: applied.error,
        needsManualReview: true,
        manualReviewReason: applied.error,
        state: "UNKNOWN",
        statusAnnouncement: applied.error,
      };
    }
    const payload = buildDispensePayload(
      current,
      dispensedMinor,
      "PARTIALLY_DISPENSED",
      reasonCode,
    );
    const dispStr = formatCurrencyAmount(dispensedMinor, currency);
    const unfulStr = formatCurrencyAmount(unfulfilledMinor, currency);
    const events = appendEvent(
      current,
      {
        stage: "DISPENSE_STATUS_CONFIRMED",
        label: "DISPENSE_STATUS_CONFIRMED (PARTIALLY_DISPENSED)",
        participant: terminalId,
        status: "warning",
        amount: dispStr,
        localOnly: false,
        detail: isDepletion
          ? `Cassette depleted after dispensing ${dispStr} (${reasonCode}). Unfulfilled amount: ${unfulStr}.`
          : `Mechanical jam after dispensing ${dispStr} (${reasonCode}). Unfulfilled amount: ${unfulStr}.`,
      },
      {
        kind: "OUTBOUND_CALL",
        stage: "DISPENSE_STATUS_CONFIRMED",
        target: terminalId,
        response: payload,
        fromState: "IN_PROGRESS",
        toState: "IN_PROGRESS",
      },
    );
    return {
      ...current,
      ...events,
      dispensedMinor,
      unfulfilledMinor,
      cassettes: applied.cassettes,
      dispensedNotes: applied.notes,
      depleted: applied.depleted,
      dispenseRecorded: true,
      jammed: !isDepletion,
      hardwareState: "PARTIALLY_DISPENSED",
      reasonCode,
      conservationValid: true,
      conservationDetail: `${formatMinorUnits(current.requestedMinor, currency)} = ${formatMinorUnits(dispensedMinor, currency)} + ${formatMinorUnits(unfulfilledMinor, currency)}`,
      currentStage: "DISPENSE_STATUS_CONFIRMED",
      stepCursor: 4,
      statusAnnouncement: isDepletion
        ? `Cassette depleted: ${dispStr} dispensed, ${unfulStr} unfulfilled (${reasonCode}).`
        : `Mechanical jam confirmed: ${dispStr} dispensed, ${unfulStr} unfulfilled (${reasonCode}).`,
    };
  }

  // Step 4 -> 5: Compensating credit outcome (or timeout / 422 rejection)
  if (current.stepCursor === 4 && current.unfulfilledMinor !== null) {
    if (scenarioId === "pre-dispense-failure") {
      return {
        ...postCompensatingCredit(
          current,
          current.unfulfilledMinor,
          "REJECTED",
          "ATM_HARDWARE_FAULT",
        ),
        stepCursor: 5,
      };
    }

    if (scenarioId === "compensation-timeout") {
      const compStr = formatCurrencyAmount(current.unfulfilledMinor, currency);
      const events = appendEvent(
        current,
        {
          stage: "COMPENSATING_CREDIT_UNKNOWN",
          label: "COMPENSATING_CREDIT_TIMEOUT → UNKNOWN",
          participant: sourceInstitution,
          status: "warning",
          amount: `+${compStr}`,
          localOnly: false,
          detail: `Compensating credit ${current.adjustmentTransactionId} timed out. Use Resolve to query ${current.adjustmentTransactionId}?leg=CREDIT and retry with the same idempotency key.`,
        },
        {
          kind: "FAULT_INJECTED",
          stage: "COMPENSATE_UNFULFILLED",
          target: sourceInstitution,
          faultId: "comp-credit-timeout",
          request: {
            transactionId: current.adjustmentTransactionId,
            idempotencyKey: current.adjustmentIdempotencyKey,
            reversalOf: null,
          },
          fromState: "IN_PROGRESS",
          toState: "UNKNOWN",
        },
      );
      return {
        ...current,
        ...events,
        compensationAttemptCount: current.compensationAttemptCount + 1,
        state: "UNKNOWN",
        pendingAction: "COMPENSATE_UNFULFILLED",
        currentStage: "COMPENSATING_CREDIT_UNKNOWN",
        stepCursor: 5,
        statusAnnouncement: `Compensating credit of ${compStr} timed out. Withdrawal is UNKNOWN (COMPENSATE_UNFULFILLED). Select Resolve to query and retry safely with the same idempotency key.`,
      };
    }

    if (scenarioId === "compensation-rejected") {
      const compStr = formatCurrencyAmount(current.unfulfilledMinor, currency);
      const events = appendEvent(
        current,
        {
          stage: "COMPENSATING_CREDIT_REJECTED",
          label: "COMPENSATING_CREDIT_REJECTED (422 AC04)",
          participant: sourceInstitution,
          status: "failure",
          amount: `+${compStr}`,
          localOnly: false,
          detail:
            "Issuing bank definitively rejected the compensating credit (AC04 closed account). Manual review required — FinSim never blindly retries a rejected compensation.",
        },
        {
          kind: "STATE_CHANGE",
          stage: "COMPENSATING_CREDIT_REJECTED",
          target: sourceInstitution,
          response: { status: 422, reasonCode: "AC04", provenance: "SYNTHETIC" },
          fromState: "IN_PROGRESS",
          toState: "UNKNOWN",
        },
      );
      return {
        ...current,
        ...events,
        compensationAttemptCount: current.compensationAttemptCount + 1,
        state: "UNKNOWN",
        pendingAction: "COMPENSATE_UNFULFILLED",
        needsManualReview: true,
        reasonCode: "AC04",
        manualReviewReason:
          "Issuing bank returned 422 REJECTED (AC04) on the compensating credit. Resolve is disabled to prevent blind retries.",
        currentStage: "COMPENSATING_CREDIT_REJECTED",
        stepCursor: 5,
        statusAnnouncement:
          "Compensating credit rejected with 422 AC04. Manual review required; Resolve is unavailable.",
      };
    }

    // Standard partial dispense / depletion compensation (or NOT_DISPENSED when computed dispense was zero)
    const finalState: "COMPLETED" | "REJECTED" =
      current.dispensedMinor === 0n ? "REJECTED" : "COMPLETED";
    const credited = postCompensatingCredit(
      current,
      current.unfulfilledMinor,
      finalState,
      current.reasonCode ?? "ATM_HARDWARE_FAULT",
    );
    if (scenarioId === "duplicate-confirmation" || scenarioId === "conflicting-confirmation") {
      return { ...credited, isComplete: false, stepCursor: 5 };
    }
    return { ...credited, stepCursor: 5 };
  }

  // Step 5 -> 6: Second notification (duplicate OR conflicting confirmation)
  if (current.stepCursor === 5) {
    if (scenarioId === "duplicate-confirmation") {
      const events = appendEvent(
        current,
        {
          stage: "DUPLICATE_IGNORED",
          label: "DUPLICATE_CONFIRMATION_IGNORED",
          participant: terminalId,
          status: "info",
          amount: null,
          localOnly: false,
          detail:
            "Identical DISPENSE_STATUS_CONFIRMED replay received. Ignored as idempotent no-op — cassettes and compensating credit were NOT modified again.",
        },
        {
          kind: "FAULT_INJECTED",
          stage: "DISPENSE_STATUS_CONFIRMED",
          target: terminalId,
          faultId: "atm-duplicate-confirmation",
          response: { deduplicated: true, provenance: "SYNTHETIC" },
          fromState: "COMPLETED",
          toState: "COMPLETED",
        },
      );
      return {
        ...current,
        ...events,
        ignoredDuplicateCount: current.ignoredDuplicateCount + 1,
        currentStage: "DUPLICATE_IGNORED",
        isComplete: true,
        stepCursor: 6,
        statusAnnouncement:
          "Duplicate confirmation ignored: cassette inventory was decremented once and only one compensating credit was posted.",
      };
    }

    if (scenarioId === "conflicting-confirmation") {
      const events = appendEvent(
        current,
        {
          stage: "CONFLICTING_OUTCOME",
          label: "CONFLICTING_CONFIRMATION (ATM_CONFLICTING_OUTCOME)",
          participant: terminalId,
          status: "failure",
          amount: reqDisplay,
          localOnly: false,
          detail:
            "Contradictory DISPENSED confirmation arrived after PARTIALLY_DISPENSED was already recorded. Surfaced as needsManualReview = true with no second adjustment.",
        },
        {
          kind: "STATE_CHANGE",
          stage: "CONFLICTING_OUTCOME",
          target: terminalId,
          response: {
            status: 409,
            reasonCode: "ATM_CONFLICTING_OUTCOME",
            previousStatus: "PARTIALLY_DISPENSED",
            receivedStatus: "DISPENSED",
            provenance: "SYNTHETIC",
          },
          fromState: current.state,
          toState: "UNKNOWN",
        },
      );
      return {
        ...current,
        ...events,
        conflictingEventDetected: true,
        needsManualReview: true,
        reasonCode: "ATM_CONFLICTING_OUTCOME",
        manualReviewReason:
          "Conflicting physical outcome received (DISPENSED after PARTIALLY_DISPENSED). No second adjustment was created; manual reconciliation is required.",
        state: "UNKNOWN",
        pendingAction: "NONE",
        currentStage: "CONFLICTING_OUTCOME",
        isComplete: true,
        stepCursor: 6,
        statusAnnouncement:
          "Conflicting confirmation detected (ATM_CONFLICTING_OUTCOME). Manual review required; no second adjustment created and Resolve is unavailable.",
      };
    }
  }

  return current;
}

/**
 * Per ADR 0002 §7, before issuing any compensating credit from `UNKNOWN` (even the first one),
 * FinSim queries `{transactionId}-adj?leg=CREDIT` at the issuing bank and checks store continuity.
 */
function queryAndCompensateFromUnknown(
  state: AtmEngineState,
  unfulfilledMinor: bigint,
  finalState: "COMPLETED" | "REJECTED",
  reasonCode: AtmReasonCode | null,
  outcome: AtmAdjustmentQueryOutcome,
): AtmEngineState {
  const { currency, sourceInstitution } = state.config;
  const compStr = formatCurrencyAmount(unfulfilledMinor, currency);
  const queryPath = `${state.adjustmentTransactionId}?leg=CREDIT`;

  if (outcome === "COMPLETED") {
    const events = appendEvent(
      state,
      {
        stage: "COMPENSATING_CREDIT_POSTED",
        label: `STATUS_QUERY ${queryPath} → COMPLETED`,
        participant: sourceInstitution,
        status: "success",
        amount: `+${compStr}`,
        localOnly: false,
        detail: `Issuing bank confirmed ${state.adjustmentTransactionId} was already posted. Finalized without sending a second credit.`,
      },
      {
        kind: "OUTBOUND_CALL",
        stage: "COMPENSATE_UNFULFILLED",
        target: sourceInstitution,
        request: { query: queryPath },
        response: { status: 200, legStatus: "COMPLETED", provenance: "SYNTHETIC" },
        fromState: "UNKNOWN",
        toState: finalState,
      },
    );
    return {
      ...state,
      ...events,
      compensatingCreditPosted: true,
      compensatingCreditMinor: unfulfilledMinor,
      state: finalState,
      pendingAction: "NONE",
      reasonCode: finalState === "REJECTED" ? (reasonCode ?? "ATM_HARDWARE_FAULT") : reasonCode,
      currentStage: "FINALIZED",
      isComplete: true,
      statusAnnouncement: `Bank confirmed ${state.adjustmentTransactionId} already COMPLETED. Withdrawal settled as ${finalState} without sending a second credit.`,
    };
  }

  if (outcome === "STORE_ID_CHANGED") {
    const events = appendEvent(
      state,
      {
        stage: "STORE_CONTINUITY_LOST",
        label: `STATUS_QUERY ${queryPath} → 404 (store ID changed)`,
        participant: sourceInstitution,
        status: "failure",
        amount: null,
        localOnly: false,
        detail:
          "Issuing bank store ID changed since debit (ADR 0002 §7). A 404 cannot prove the compensation is absent; manual review required and no credit was sent.",
      },
      {
        kind: "OUTBOUND_CALL",
        stage: "COMPENSATE_UNFULFILLED",
        target: sourceInstitution,
        request: { query: queryPath },
        response: { status: 404, code: "STORE_ID_CHANGED" },
        fromState: "UNKNOWN",
        toState: "UNKNOWN",
      },
    );
    return {
      ...state,
      ...events,
      state: "UNKNOWN",
      pendingAction: "COMPENSATE_UNFULFILLED",
      needsManualReview: true,
      manualReviewReason:
        "Issuing bank store continuity could not be established (store ID changed). Compensation and Resolve are blocked to prevent double crediting.",
      currentStage: "STORE_CONTINUITY_LOST",
      statusAnnouncement:
        "Manual review required: issuing bank store ID changed. Compensation was NOT sent and Resolve is unavailable.",
    };
  }

  if (outcome === "REJECTED") {
    const events = appendEvent(
      state,
      {
        stage: "COMPENSATING_CREDIT_REJECTED",
        label: `STATUS_QUERY ${queryPath} → REJECTED (AC04)`,
        participant: sourceInstitution,
        status: "failure",
        amount: null,
        localOnly: false,
        detail:
          "Issuing bank confirmed the compensating credit was previously REJECTED (AC04). Manual review required — FinSim never sends a rejected compensation again.",
      },
      {
        kind: "OUTBOUND_CALL",
        stage: "COMPENSATE_UNFULFILLED",
        target: sourceInstitution,
        request: { query: queryPath },
        response: { status: 200, legStatus: "REJECTED", reasonCode: "AC04", provenance: "SYNTHETIC" },
        fromState: "UNKNOWN",
        toState: "UNKNOWN",
      },
    );
    return {
      ...state,
      ...events,
      state: "UNKNOWN",
      pendingAction: "COMPENSATE_UNFULFILLED",
      needsManualReview: true,
      reasonCode: "AC04",
      manualReviewReason:
        "Issuing bank recorded the compensating credit as REJECTED (AC04). Resolve is disabled to prevent blind retries.",
      currentStage: "COMPENSATING_CREDIT_REJECTED",
      statusAnnouncement:
        "Manual review required: bank recorded compensating credit as REJECTED (AC04). Resolve is unavailable.",
    };
  }

  if (outcome === "INCONCLUSIVE") {
    const events = appendEvent(
      state,
      {
        stage: "COMPENSATING_CREDIT_UNKNOWN",
        label: `STATUS_QUERY ${queryPath} → INCONCLUSIVE`,
        participant: sourceInstitution,
        status: "warning",
        amount: null,
        localOnly: false,
        detail:
          "Issuing bank status query timed out or failed inconclusively. Withdrawal stays UNKNOWN (COMPENSATE_UNFULFILLED); no credit was sent.",
      },
      {
        kind: "OUTBOUND_CALL",
        stage: "COMPENSATE_UNFULFILLED",
        target: sourceInstitution,
        request: { query: queryPath },
        response: { status: 503, code: "INCONCLUSIVE" },
        fromState: "UNKNOWN",
        toState: "UNKNOWN",
      },
    );
    return {
      ...state,
      ...events,
      state: "UNKNOWN",
      pendingAction: "COMPENSATE_UNFULFILLED",
      currentStage: "COMPENSATING_CREDIT_UNKNOWN",
      statusAnnouncement:
        "Bank adjustment inquiry was inconclusive. Withdrawal stays UNKNOWN (COMPENSATE_UNFULFILLED); no credit was sent.",
    };
  }

  // NOT_FOUND_SAME_STORE: bank store ID matches and adjustment leg is absent -> safe to send once
  const queryEv = appendEvent(
    state,
    {
      stage: "COMPENSATING_CREDIT_POSTED",
      label: `STATUS_QUERY ${queryPath} → 404 (store ID verified)`,
      participant: sourceInstitution,
      status: "info",
      amount: null,
      localOnly: false,
      detail: `Issuing bank store continuity verified and no prior record of ${state.adjustmentTransactionId} exists. Dispatching with key ${state.adjustmentIdempotencyKey}.`,
    },
    {
      kind: "OUTBOUND_CALL",
      stage: "COMPENSATE_UNFULFILLED",
      target: sourceInstitution,
      request: { query: queryPath, storeIdContinuityVerified: true },
      response: { status: 404, code: "LEG_NOT_FOUND" },
    },
  );
  return postCompensatingCredit(
    { ...state, ...queryEv },
    unfulfilledMinor,
    finalState,
    reasonCode,
  );
}

/**
 * Executes `POST /api/v1/transfers/{id}/resolve` semantics strictly matching ADR 0002 §5 and §7.
 * Never re-sends a physical dispense command on ATM 404, always queries `{txId}-adj?leg=CREDIT`
 * before compensating from `UNKNOWN`, and never runs when manual review is required.
 */
export function resolveAtmWithdrawal(
  current: AtmEngineState,
  options: AtmResolveOptions = {},
): AtmEngineState {
  if (current.state !== "UNKNOWN" || current.needsManualReview) {
    return current;
  }

  const { currency, queryResolution, terminalId } = current.config;
  const adjustmentOutcome = options.adjustmentQueryOutcome ?? "NOT_FOUND_SAME_STORE";

  // Case A: Resolve pending compensating credit (query {txId}-adj?leg=CREDIT, verify store continuity)
  if (current.pendingAction === "COMPENSATE_UNFULFILLED" && current.unfulfilledMinor !== null) {
    const finalState: "COMPLETED" | "REJECTED" =
      current.dispensedMinor === 0n ? "REJECTED" : "COMPLETED";
    return queryAndCompensateFromUnknown(
      current,
      current.unfulfilledMinor,
      finalState,
      current.reasonCode,
      adjustmentOutcome,
    );
  }

  // Case B: Resolve pending ATM dispense status (QUERY_DISPENSE) — NEVER re-send physical dispense
  if (current.pendingAction === "QUERY_DISPENSE") {
    if (queryResolution === "DIAGNOSTICS_PENDING") {
      const events = appendEvent(
        current,
        {
          stage: "DIAGNOSTICS_PENDING",
          label: "STATUS_QUERY → DIAGNOSTICS_PENDING",
          participant: terminalId,
          status: "warning",
          amount: null,
          localOnly: false,
          detail:
            "ATM diagnostics are still unsettled. Withdrawal remains UNKNOWN (QUERY_DISPENSE) with automatic compensation blocked.",
        },
        {
          kind: "OUTBOUND_CALL",
          stage: "QUERY_DISPENSE",
          target: terminalId,
          response: buildDispensePayload(current, 0n, "DIAGNOSTICS_PENDING"),
          fromState: "UNKNOWN",
          toState: "UNKNOWN",
        },
      );
      return {
        ...current,
        ...events,
        statusAnnouncement:
          "ATM still reports DIAGNOSTICS_PENDING. Withdrawal remains UNKNOWN; compensation stays blocked.",
      };
    }

    if (queryResolution === "LEG_NOT_FOUND" || queryResolution === "NOT_DISPENSED") {
      const isNotFound = queryResolution === "LEG_NOT_FOUND";
      const conservation = validateConservation(current.requestedMinor, 0n, current.requestedMinor);
      const queryEvents = appendEvent(
        current,
        {
          stage: "DISPENSE_STATUS_CONFIRMED",
          label: isNotFound
            ? "STATUS_QUERY → 404 LEG_NOT_FOUND"
            : "STATUS_QUERY → NOT_DISPENSED",
          participant: terminalId,
          status: "warning",
          amount: formatCurrencyAmount(0n, currency),
          localOnly: false,
          detail: isNotFound
            ? "An authoritative 404 from the ATM means no dispense was ever recorded; this is different from a timeout. FinSim never re-sends a physical dispense and compensates the full debit."
            : "ATM confirmed zero banknotes dispensed. Compensating the full debit.",
        },
        {
          kind: "OUTBOUND_CALL",
          stage: "QUERY_DISPENSE",
          target: terminalId,
          response: isNotFound
            ? { status: 404, code: "LEG_NOT_FOUND" }
            : buildDispensePayload(current, 0n, "NOT_DISPENSED", "ATM_HARDWARE_FAULT"),
        },
      );
      const updated: AtmEngineState = {
        ...current,
        ...queryEvents,
        dispensedMinor: 0n,
        unfulfilledMinor: current.requestedMinor,
        hardwareState: "NOT_DISPENSED",
        reasonCode: "ATM_HARDWARE_FAULT",
        authoritativeNotFoundNote: isNotFound,
        dispenseRecorded: true,
        pendingAction: "COMPENSATE_UNFULFILLED",
        conservationValid: conservation.valid,
        conservationDetail: `${formatMinorUnits(current.requestedMinor, currency)} = ${formatMinorUnits(0n, currency)} + ${formatMinorUnits(current.requestedMinor, currency)}`,
      };
      return queryAndCompensateFromUnknown(
        updated,
        current.requestedMinor,
        "REJECTED",
        "ATM_HARDWARE_FAULT",
        adjustmentOutcome,
      );
    }

    if (queryResolution === "DISPENSED") {
      const applied = applyDispenseOutcomeToCassettes(
        current.cassettes,
        current.requestedMinor,
        currency,
      );
      if (!applied.ok) {
        return { ...current, errorMessage: applied.error, needsManualReview: true, manualReviewReason: applied.error };
      }
      const events = appendEvent(
        current,
        {
          stage: "DISPENSE_STATUS_CONFIRMED",
          label: "STATUS_QUERY → DISPENSED",
          participant: terminalId,
          status: "success",
          amount: formatCurrencyAmount(current.requestedMinor, currency),
          localOnly: false,
          detail: "ATM confirmed full cash delivery. No compensating credit is issued.",
        },
        {
          kind: "OUTBOUND_CALL",
          stage: "QUERY_DISPENSE",
          target: terminalId,
          response: buildDispensePayload(current, current.requestedMinor, "DISPENSED"),
          fromState: "UNKNOWN",
          toState: "COMPLETED",
        },
      );
      return {
        ...current,
        ...events,
        dispensedMinor: current.requestedMinor,
        unfulfilledMinor: 0n,
        cassettes: applied.cassettes,
        dispensedNotes: applied.notes,
        depleted: applied.depleted,
        dispenseRecorded: true,
        hardwareState: "DISPENSED",
        conservationValid: true,
        conservationDetail: `${formatMinorUnits(current.requestedMinor, currency)} = ${formatMinorUnits(current.requestedMinor, currency)} + ${formatMinorUnits(0n, currency)}`,
        state: "COMPLETED",
        pendingAction: "NONE",
        currentStage: "FINALIZED",
        isComplete: true,
        statusAnnouncement: "Resolve confirmed full dispense. Withdrawal COMPLETED with no compensating credit.",
      };
    }

    // PARTIALLY_DISPENSED (routes zero-dispense strictly to NOT_DISPENSED -> REJECTED)
    const { dispensedMinor, preferredDenomMinor } = computePartialDispenseMinor(
      current.requestedMinor,
      currency,
    );
    const unfulfilledMinor = current.requestedMinor - dispensedMinor;
    if (dispensedMinor === 0n) {
      const zeroEvents = appendEvent(
        current,
        {
          stage: "DISPENSE_STATUS_CONFIRMED",
          label: "STATUS_QUERY → NOT_DISPENSED",
          participant: terminalId,
          status: "warning",
          amount: formatCurrencyAmount(0n, currency),
          localOnly: false,
          detail: "Confirmed zero banknotes dispensed. Querying issuing bank before full compensation.",
        },
        {
          kind: "OUTBOUND_CALL",
          stage: "QUERY_DISPENSE",
          target: terminalId,
          response: buildDispensePayload(current, 0n, "NOT_DISPENSED", "ATM_HARDWARE_FAULT"),
        },
      );
      const updatedZero: AtmEngineState = {
        ...current,
        ...zeroEvents,
        dispensedMinor: 0n,
        unfulfilledMinor: current.requestedMinor,
        dispenseRecorded: true,
        hardwareState: "NOT_DISPENSED",
        reasonCode: "ATM_HARDWARE_FAULT",
        pendingAction: "COMPENSATE_UNFULFILLED",
        conservationValid: true,
        conservationDetail: `${formatMinorUnits(current.requestedMinor, currency)} = ${formatMinorUnits(0n, currency)} + ${formatMinorUnits(current.requestedMinor, currency)}`,
      };
      return queryAndCompensateFromUnknown(
        updatedZero,
        current.requestedMinor,
        "REJECTED",
        "ATM_HARDWARE_FAULT",
        adjustmentOutcome,
      );
    }

    const applied = applyDispenseOutcomeToCassettes(
      current.cassettes,
      dispensedMinor,
      currency,
      preferredDenomMinor,
    );
    if (!applied.ok) {
      return { ...current, errorMessage: applied.error, needsManualReview: true, manualReviewReason: applied.error };
    }
    const queryEvents = appendEvent(
      current,
      {
        stage: "DISPENSE_STATUS_CONFIRMED",
        label: "STATUS_QUERY → PARTIALLY_DISPENSED",
        participant: terminalId,
        status: "warning",
        amount: formatCurrencyAmount(dispensedMinor, currency),
        localOnly: false,
        detail: `ATM confirmed ${formatCurrencyAmount(dispensedMinor, currency)} dispensed before fault. Querying issuing bank before crediting ${formatCurrencyAmount(unfulfilledMinor, currency)}.`,
      },
      {
        kind: "OUTBOUND_CALL",
        stage: "QUERY_DISPENSE",
        target: terminalId,
        response: buildDispensePayload(
          current,
          dispensedMinor,
          "PARTIALLY_DISPENSED",
          "ATM_HARDWARE_FAULT",
        ),
      },
    );
    const updated: AtmEngineState = {
      ...current,
      ...queryEvents,
      dispensedMinor,
      unfulfilledMinor,
      cassettes: applied.cassettes,
      dispensedNotes: applied.notes,
      depleted: applied.depleted,
      dispenseRecorded: true,
      jammed: true,
      hardwareState: "PARTIALLY_DISPENSED",
      reasonCode: "ATM_HARDWARE_FAULT",
      pendingAction: "COMPENSATE_UNFULFILLED",
      conservationValid: true,
      conservationDetail: `${formatMinorUnits(current.requestedMinor, currency)} = ${formatMinorUnits(dispensedMinor, currency)} + ${formatMinorUnits(unfulfilledMinor, currency)}`,
    };
    return queryAndCompensateFromUnknown(
      updated,
      unfulfilledMinor,
      "COMPLETED",
      "ATM_HARDWARE_FAULT",
      adjustmentOutcome,
    );
  }

  return current;
}

/** Projects engine state into the shared Demo/Live `AtmViewModel`. */
export function buildAtmViewModel(state: AtmEngineState, isRunning: boolean): AtmViewModel {
  const { currency } = state.config;
  const scenario = getAtmScenario(state.config.scenarioId);
  const cassetteRows: AtmCassetteRow[] = state.cassettes.map((slot) => {
    const remainingCount = slot.initialCount - slot.dispensedCount;
    return {
      denomination: formatCurrencyAmount(slot.denominationMinor, currency),
      denominationMinor: slot.denominationMinor,
      initialCount: slot.initialCount,
      dispensedCount: slot.dispensedCount,
      remainingCount,
      remainingValue: formatCurrencyAmount(slot.denominationMinor * BigInt(remainingCount), currency),
    };
  });

  const netImpactMinor = state.debitCommitted
    ? state.compensatingCreditPosted && state.compensatingCreditMinor !== null
      ? state.compensatingCreditMinor - state.requestedMinor
      : -state.requestedMinor
    : 0n;

  const isUnknownBlocked = state.state === "UNKNOWN" && state.dispensedMinor === null;

  return {
    mode: state.mode,
    transactionId: state.transactionId,
    scenarioId: scenario.id,
    scenarioLabel: scenario.label,
    scenarioDescription: scenario.description,
    currency,
    sourceInstitution: state.config.sourceInstitution,
    sourceAccount: state.config.sourceAccount,
    terminalId: state.config.terminalId,
    seed: state.config.seed,
    state: state.state,
    pendingAction: state.pendingAction,
    needsManualReview: state.needsManualReview,
    manualReviewReason: state.manualReviewReason,
    hardwareState: state.hardwareState,
    reasonCode: state.reasonCode,
    currentStage: state.currentStage,
    canResolve: state.state === "UNKNOWN" && !state.needsManualReview,
    isComplete: state.isComplete,
    isRunning,
    authoritativeNotFoundNote: state.authoritativeNotFoundNote,
    jammed: state.jammed,
    depleted: state.depleted,
    ignoredDuplicateCount: state.ignoredDuplicateCount,
    conflictingEventDetected: state.conflictingEventDetected,
    compensationAttemptCount: state.compensationAttemptCount,
    dispensedNotes: state.dispensedNotes,
    cassettes: cassetteRows,
    totalCassetteValue: formatCurrencyAmount(totalCassetteRemainingMinor(state.cassettes), currency),
    reconciliation: {
      requestedAmount: formatMinorUnits(state.requestedMinor, currency),
      dispensedAmount:
        state.dispensedMinor !== null ? formatMinorUnits(state.dispensedMinor, currency) : null,
      unfulfilledAmount:
        state.unfulfilledMinor !== null ? formatMinorUnits(state.unfulfilledMinor, currency) : null,
      initialDebitDisplay: state.debitCommitted
        ? `-${formatCurrencyAmount(state.requestedMinor, currency)}`
        : formatCurrencyAmount(0n, currency),
      dispensedDisplay:
        state.dispensedMinor !== null
          ? formatCurrencyAmount(state.dispensedMinor, currency)
          : "Unverified",
      unfulfilledDisplay: isUnknownBlocked
        ? "Blocked (UNKNOWN)"
        : state.unfulfilledMinor !== null
          ? formatCurrencyAmount(state.unfulfilledMinor, currency)
          : "Pending",
      compensatingCreditDisplay: isUnknownBlocked
        ? "Blocked"
        : state.compensatingCreditPosted && state.compensatingCreditMinor !== null
          ? `+${formatCurrencyAmount(state.compensatingCreditMinor, currency)}`
          : formatCurrencyAmount(0n, currency),
      compensatingCreditPosted: state.compensatingCreditPosted,
      compensatingCreditAmount:
        state.compensatingCreditMinor !== null
          ? formatMinorUnits(state.compensatingCreditMinor, currency)
          : null,
      finalCustomerImpactDisplay: state.debitCommitted
        ? formatCurrencyAmount(netImpactMinor, currency)
        : formatCurrencyAmount(0n, currency),
      adjustmentTransactionId: state.adjustmentTransactionId,
      adjustmentIdempotencyKey: state.adjustmentIdempotencyKey,
      reversalOf: null,
      conservationValid: state.conservationValid,
      conservationEquation:
        state.dispensedMinor !== null && state.unfulfilledMinor !== null
          ? `${formatMinorUnits(state.requestedMinor, currency)} = ${formatMinorUnits(state.dispensedMinor, currency)} + ${formatMinorUnits(state.unfulfilledMinor, currency)}`
          : `${formatMinorUnits(state.requestedMinor, currency)} = ? + ?`,
      conservationDetail: state.conservationDetail,
    },
    timeline: state.timeline,
    traceEvents: state.traceEvents,
    statusAnnouncement: state.statusAnnouncement,
    errorMessage: state.errorMessage,
  };
}
